import { createHash } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import {
  PLUGIN_TYPES,
  type DetailReply,
  type IndexStatus,
  type ModuleDetail,
  type ModuleEntry,
  type PluginType,
  type SearchReply,
  type SearchRequest,
} from '@shared/modules'
import type { Controller } from '../bridge/controller'
import { log } from '../log'
import { collectionOf, parseDetails, parseList, PLUGIN_NAME, searchText } from './parse'
import { ModuleSearch } from './search'

export interface CatalogDeps {
  controller: () => Promise<Controller>
  findTool: (tool: 'ansible-doc' | 'ansible-galaxy') => Promise<string | undefined>
  /** The environment of the tools (the project's Ansible); the controller's own when undefined. */
  env: () => Promise<Readonly<Record<string, string>> | undefined>
  /** The project folder: Ansible looks for the collections of the project there too. */
  cwd: () => Promise<string | undefined>
  /** The file the index is kept in between runs. */
  cacheFile: string
  /** How many `ansible-doc` runs go at once. Default 3. */
  concurrency?: number
  /** Plugin names per `ansible-doc` run when reading the texts. Default 40. */
  batchSize?: number
}

const CACHE_VERSION = 1
const DEFAULT_LIMIT = 200

interface Cache {
  version: number
  fingerprint: string
  entries: ModuleEntry[]
  texts: Record<string, string>
}

async function mapLimit<T>(
  items: readonly T[],
  limit: number,
  work: (item: T) => Promise<void>,
): Promise<void> {
  let next = 0
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) await work(items[next++]!)
    }),
  )
}

/** The `{path: {collection: {version}}}` of `ansible-galaxy collection list --format json` as `name@version`. */
export function collectionVersions(stdout: string): string[] {
  const start = stdout.indexOf('{')
  if (start === -1) return []
  try {
    const parsed = JSON.parse(stdout.slice(start)) as Record<
      string,
      Record<string, { version?: string }>
    >
    const found = new Set<string>()
    for (const collections of Object.values(parsed))
      for (const [name, info] of Object.entries(collections))
        found.add(`${name}@${info?.version ?? '?'}`)
    return [...found].sort()
  } catch {
    return []
  }
}

/**
 * The list of everything `ansible-doc` knows (modules and the main kinds of plugin), searchable.
 *
 * Reading it all is slow with many collections, so it is done once in the background, with
 * progress, and kept in a file; the file is used again as long as ansible-core and the
 * collections are the same. The search works as soon as the names are read; the texts that
 * improve it follow. A collection or a batch that `ansible-doc` cannot read is skipped and
 * counted, the rest is complete.
 */
export class ModuleCatalog {
  private current: IndexStatus = { state: 'idle' }
  private search: ModuleSearch | undefined
  private generation = 0
  private builtFor: string | undefined
  private readonly listeners = new Set<(status: IndexStatus) => void>()

  constructor(private readonly deps: CatalogDeps) {}

  get status(): IndexStatus {
    return this.current
  }

  subscribe(listener: (status: IndexStatus) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private setStatus(status: IndexStatus): void {
    this.current = status
    for (const listener of this.listeners) listener(status)
  }

  /** Starts reading when that has not happened (or the project changed); returns at once. */
  async ensure(): Promise<void> {
    const where = (await this.deps.cwd()) ?? ''
    if (this.current.state === 'building') return
    if (this.current.state !== 'idle' && this.current.state !== 'failed' && this.builtFor === where)
      return
    void this.build(false, where)
  }

  /** Reads everything again, without the cache (after the user installed a collection, say). */
  async rebuild(): Promise<void> {
    void this.build(true, (await this.deps.cwd()) ?? '')
  }

  async query(request: SearchRequest): Promise<SearchReply> {
    await this.ensure()
    const options = {
      limit: Math.min(Math.max(request.limit ?? DEFAULT_LIMIT, 1), 1000),
      ...(request.collection && { collection: request.collection }),
      ...(request.type && { type: request.type }),
    }
    const found = this.search?.search(request.query, options) ?? { hits: [], total: 0 }
    return {
      ...found,
      collections: this.search?.collections() ?? [],
      status: this.current,
    }
  }

  async detail(name: string, type?: PluginType): Promise<DetailReply> {
    if (!PLUGIN_NAME.test(name)) return { status: 'not-found' }
    const tool = await this.deps.findTool('ansible-doc')
    if (!tool) return { status: 'no-ansible' }
    const kind = type ?? this.search?.entries.find((entry) => entry.name === name)?.type ?? 'module'
    const result = await this.run(tool, ['-t', kind, '--json', name], await this.runOptions())
    const details = result ? parseDetails(result.stdout, kind) : new Map<string, ModuleDetail>()
    const detail = details.get(name) ?? [...details.values()][0]
    return detail ? { status: 'ok', detail } : { status: 'not-found' }
  }

  /* ---------- reading ---------- */

  private async runOptions() {
    const env = await this.deps.env()
    const cwd = await this.deps.cwd()
    return {
      timeoutMs: 5 * 60_000,
      maxCapturedBytes: 64 * 1024 * 1024,
      ...(env && { env }),
      ...(cwd && { cwd }),
    }
  }

  /** Runs a tool; undefined when it could not run or ended with an error. */
  private async run(
    tool: string,
    args: string[],
    options: Awaited<ReturnType<ModuleCatalog['runOptions']>>,
  ): Promise<{ stdout: string } | undefined> {
    try {
      const result = await (await this.deps.controller()).run(tool, args, options)
      return result.exitCode === 0 ? { stdout: result.stdout } : undefined
    } catch (error) {
      log.warn(`${tool} ${args.slice(0, 3).join(' ')} failed`, error)
      return undefined
    }
  }

  private async fingerprint(
    doc: string,
    options: Awaited<ReturnType<ModuleCatalog['runOptions']>>,
  ): Promise<{ fingerprint: string; collections: string[] }> {
    const version = await this.run(doc, ['--version'], options)
    const core =
      /\[core ([^\]]+)\]/.exec(version?.stdout ?? '')?.[1] ?? version?.stdout.split('\n')[0] ?? ''
    const galaxy = await this.deps.findTool('ansible-galaxy')
    const listed = galaxy
      ? await this.run(galaxy, ['collection', 'list', '--format', 'json'], options)
      : undefined
    const versions = collectionVersions(listed?.stdout ?? '')
    const fingerprint = createHash('sha1')
      .update([String(CACHE_VERSION), core, ...versions].join('\n'))
      .digest('hex')
    return { fingerprint, collections: versions.map((entry) => entry.split('@')[0]!) }
  }

  private async readCache(fingerprint: string): Promise<Cache | undefined> {
    try {
      const cache = JSON.parse(await readFile(this.deps.cacheFile, 'utf8')) as Cache
      return cache.version === CACHE_VERSION && cache.fingerprint === fingerprint
        ? cache
        : undefined
    } catch {
      return undefined
    }
  }

  private async writeCache(cache: Cache): Promise<void> {
    try {
      await mkdir(dirname(this.deps.cacheFile), { recursive: true })
      const temporary = `${this.deps.cacheFile}.tmp`
      await writeFile(temporary, JSON.stringify(cache))
      await rename(temporary, this.deps.cacheFile)
    } catch (error) {
      log.warn('Could not keep the module index', error)
    }
  }

  private async build(force: boolean, where: string): Promise<void> {
    const generation = ++this.generation
    const stale = () => generation !== this.generation
    this.builtFor = where
    try {
      const doc = await this.deps.findTool('ansible-doc')
      if (!doc) return this.setStatus({ state: 'no-ansible' })
      this.setStatus({ state: 'building', phase: 'list', done: 0, total: 0 })
      const options = await this.runOptions()
      const { fingerprint, collections } = await this.fingerprint(doc, options)

      if (!force) {
        const cache = await this.readCache(fingerprint)
        if (cache && !stale()) {
          this.search = new ModuleSearch(cache.entries, new Map(Object.entries(cache.texts)))
          return this.setStatus({
            state: 'ready',
            count: cache.entries.length,
            fromCache: true,
            problems: 0,
          })
        }
      }

      let problems = 0
      const entries = new Map<string, ModuleEntry>()
      const add = (type: PluginType, list: Record<string, string>) => {
        for (const [name, short] of Object.entries(list))
          if (!entries.has(`${type}:${name}`))
            entries.set(`${type}:${name}`, {
              name,
              type,
              collection: collectionOf(name),
              shortDescription: short,
            })
      }
      const concurrency = this.deps.concurrency ?? 3
      await mapLimit([...PLUGIN_TYPES], concurrency, async (type) => {
        const all = await this.run(doc, ['-t', type, '--list', '--json'], options)
        const parsed = all && parseList(all.stdout)
        if (parsed) return add(type, parsed)
        // One broken module in one collection makes the whole list fail: ask collection by collection.
        for (const collection of [
          'ansible.builtin',
          ...collections.filter((name) => name !== 'ansible.builtin'),
        ]) {
          if (stale()) return
          const part = await this.run(doc, ['-t', type, '--list', '--json', collection], options)
          const list = part && parseList(part.stdout)
          if (list) add(type, list)
          else problems++
        }
      })
      if (stale()) return

      const list = [...entries.values()].sort((a, b) => a.name.localeCompare(b.name))
      this.search = new ModuleSearch(list)
      const texts = new Map<string, string>()
      const total = list.length
      let done = 0
      this.setStatus({ state: 'building', phase: 'details', done, total })

      // The texts, in batches; a batch that fails is split, so one broken module costs only itself.
      const batchSize = this.deps.batchSize ?? 40
      const batches: Array<{ type: PluginType; names: string[] }> = []
      for (const type of PLUGIN_TYPES) {
        const names = list.filter((entry) => entry.type === type).map((entry) => entry.name)
        for (let at = 0; at < names.length; at += batchSize)
          batches.push({ type, names: names.slice(at, at + batchSize) })
      }
      const read = async (type: PluginType, names: string[]): Promise<void> => {
        if (stale() || names.length === 0) return
        const result = await this.run(doc, ['-t', type, '--json', ...names], options)
        if (result) {
          for (const [name, detail] of parseDetails(result.stdout, type))
            texts.set(name, searchText(detail))
        } else if (names.length > 1) {
          const half = Math.ceil(names.length / 2)
          await read(type, names.slice(0, half))
          await read(type, names.slice(half))
          return
        } else {
          problems++
        }
      }
      await mapLimit(batches, concurrency, async (batch) => {
        await read(batch.type, batch.names)
        done += batch.names.length
        if (!stale()) this.setStatus({ state: 'building', phase: 'details', done, total })
      })
      if (stale()) return

      this.search = new ModuleSearch(list, texts)
      await this.writeCache({
        version: CACHE_VERSION,
        fingerprint,
        entries: list,
        texts: Object.fromEntries(texts),
      })
      this.setStatus({ state: 'ready', count: list.length, fromCache: false, problems })
    } catch (error) {
      if (stale()) return
      log.error('Could not build the module index', error)
      this.setStatus({
        state: 'failed',
        message: error instanceof Error ? error.message : String(error),
      })
    }
  }
}
