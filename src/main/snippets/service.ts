import { mkdir, readdir, readFile, rm, stat, writeFile, rename } from 'node:fs/promises'
import { join } from 'node:path'
import {
  checkBody,
  MAX_SNIPPET_BYTES,
  MAX_SNIPPET_FILES,
  MAX_SNIPPET_NAME,
  parseSnippetFile,
  serializeSnippet,
  slugOf,
  SNIPPET_FOLDER,
  type Snippet,
  type SnippetList,
  type SnippetProblem,
  type SnippetScope,
} from '@shared/snippet'
import { writeTextFile } from '../workspace/files'

/*
 * Reads and writes the snippets: those of the project (`.playwerk/snippets/*.yml`, in the
 * repository) and the personal ones (a folder in the app data). Files are small and read whole.
 */

export class SnippetError extends Error {
  constructor(
    readonly reason: 'invalid' | 'no-project' | 'not-found' | 'exists',
    message: string,
  ) {
    super(message)
    this.name = 'SnippetError'
  }
}

export interface SnippetDeps {
  /** The open project's folder. */
  projectRoot: () => Promise<string | undefined>
  /** Folder of the personal snippets. */
  personalDir: () => string
}

const FILE = /^[a-z0-9][a-z0-9-]{0,63}\.ya?ml$/

export interface SaveRequest {
  scope: SnippetScope
  name: string
  description: string
  body: string
  /** Replace this snippet (same scope) instead of making a new file. */
  replaceId?: string | undefined
}

export class SnippetService {
  constructor(private readonly deps: SnippetDeps) {}

  private async dir(scope: SnippetScope): Promise<string | undefined> {
    if (scope === 'personal') return this.deps.personalDir()
    const root = await this.deps.projectRoot()
    return root ? join(root, SNIPPET_FOLDER) : undefined
  }

  private async readScope(scope: SnippetScope, problems: SnippetProblem[]): Promise<Snippet[]> {
    const dir = await this.dir(scope)
    if (!dir) return []
    let names: string[]
    try {
      names = (await readdir(dir)).filter((name) => FILE.test(name)).sort()
    } catch {
      return []
    }
    const snippets: Snippet[] = []
    for (const file of names.slice(0, MAX_SNIPPET_FILES)) {
      try {
        const info = await stat(join(dir, file))
        if (!info.isFile()) continue
        if (info.size > MAX_SNIPPET_BYTES) {
          problems.push({ scope, file, message: 'the file is too large' })
          continue
        }
        const parsed = parseSnippetFile(await readFile(join(dir, file), 'utf8'))
        if (!parsed.ok) problems.push({ scope, file, message: parsed.message })
        else
          snippets.push({
            id: `${scope}:${file}`,
            scope,
            file,
            name: parsed.name,
            description: parsed.description,
            body: parsed.body,
          })
      } catch (error) {
        problems.push({ scope, file, message: (error as Error).message })
      }
    }
    return snippets
  }

  async list(): Promise<SnippetList> {
    const problems: SnippetProblem[] = []
    const snippets = [
      ...(await this.readScope('team', problems)),
      ...(await this.readScope('personal', problems)),
    ]
    return { snippets, problems }
  }

  async save(request: SaveRequest): Promise<Snippet> {
    const name = request.name.trim()
    if (name === '' || name.length > MAX_SNIPPET_NAME)
      throw new SnippetError('invalid', 'The name is missing or too long.')
    const problem = checkBody(request.body)
    if (problem) throw new SnippetError('invalid', `The body is not usable: ${problem}`)
    const text = serializeSnippet({
      name,
      description: request.description.trim(),
      body: request.body,
    })
    if (Buffer.byteLength(text) > MAX_SNIPPET_BYTES)
      throw new SnippetError('invalid', 'The snippet is too large.')
    const dir = await this.dir(request.scope)
    if (!dir) throw new SnippetError('no-project', 'No project is open.')

    let file: string
    if (request.replaceId) {
      const [scope, existing] = splitId(request.replaceId)
      if (scope !== request.scope || !existing)
        throw new SnippetError('invalid', 'The snippet to replace is not in that place.')
      file = existing
    } else {
      // A new file: the name decides, a number is added when the name is taken.
      const taken = new Set(await readdir(dir).catch(() => [] as string[]))
      const slug = slugOf(name)
      file = `${slug}.yml`
      for (let n = 2; taken.has(file); n++) file = `${slug}-${n}.yml`
    }
    if (request.scope === 'team') {
      const root = (await this.deps.projectRoot())!
      await writeTextFile(root, `${SNIPPET_FOLDER}/${file}`, text)
    } else {
      await mkdir(dir, { recursive: true, mode: 0o700 })
      const target = join(dir, file)
      const temp = `${target}.${process.pid}.tmp`
      await writeFile(temp, text, { mode: 0o600 })
      await rename(temp, target)
    }
    return {
      id: `${request.scope}:${file}`,
      scope: request.scope,
      file,
      name,
      description: request.description.trim(),
      body: request.body,
    }
  }

  async remove(id: string): Promise<void> {
    const [scope, file] = splitId(id)
    if (!scope || !file) throw new SnippetError('not-found', 'No such snippet.')
    const dir = await this.dir(scope)
    if (!dir) throw new SnippetError('no-project', 'No project is open.')
    await rm(join(dir, file), { force: false }).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') throw new SnippetError('not-found', 'No such snippet.')
      throw error
    })
  }
}

function splitId(id: string): [SnippetScope | undefined, string | undefined] {
  const at = id.indexOf(':')
  const scope = id.slice(0, at)
  const file = id.slice(at + 1)
  return [
    scope === 'team' || scope === 'personal' ? scope : undefined,
    FILE.test(file) ? file : undefined,
  ]
}
