import { mkdir, readdir, readFile, rename, stat, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { ProjectModel } from '@shared/project-model/types'
import {
  firstEntryPoint,
  readArgumentSpecs,
  readVariablesFile,
  VARIABLES_FILE,
  writeArgumentSpecMeta,
  writeVariableMeta,
  type ArgumentOption,
  type LibraryEntry,
  type LibraryResult,
  type SetDescriptionResult,
  type VariableMeta,
  type VariableMetaInput,
} from '@shared/var-library'
import type { VariableDoc } from '../docs/variable-docs'

export interface LibraryDeps {
  getRoot: () => Promise<string | undefined>
  model: () => Promise<ProjectModel>
  docs: (root: string) => Promise<Record<string, VariableDoc>>
}

export class LibraryInputError extends Error {}

const SPEC_NAMES = ['argument_specs.yml', 'argument_specs.yaml']
const ROLE_NAME = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/
const MAX_FILE_BYTES = 1024 * 1024

/**
 * The variable library: every variable of the project with its description, where the
 * description comes from, and what the model knows about it. The one description of a variable
 * lives in the role's `meta/argument_specs.yml` when only that role defines it, otherwise in
 * `docs/variables.yml`; the `#|` comment above a variable is documentation in the file itself and
 * is shown next to it.
 */
export class LibraryService {
  constructor(private readonly deps: LibraryDeps) {}

  private async root(): Promise<string> {
    const root = await this.deps.getRoot()
    if (!root) throw new LibraryInputError('No project is open.')
    return root
  }

  private async read(path: string): Promise<string | undefined> {
    const info = await stat(path).catch(() => undefined)
    if (!info?.isFile() || info.size > MAX_FILE_BYTES) return undefined
    return readFile(path, 'utf8').catch(() => undefined)
  }

  /** The `argument_specs.yml` of each role that has one: role name → relative path. */
  private async specFiles(root: string): Promise<Map<string, string>> {
    const found = new Map<string, string>()
    const roles = await readdir(join(root, 'roles'), { withFileTypes: true }).catch(() => [])
    for (const role of roles) {
      if (!role.isDirectory() || !ROLE_NAME.test(role.name)) continue
      for (const file of SPEC_NAMES) {
        const rel = `roles/${role.name}/meta/${file}`
        if ((await stat(join(root, rel)).catch(() => undefined))?.isFile()) {
          found.set(role.name, rel)
          break
        }
      }
    }
    return found
  }

  async list(): Promise<LibraryResult> {
    const root = await this.root()
    const model = await this.deps.model()
    const docs = await this.deps.docs(root)
    const problems: LibraryResult['problems'] = []

    const meta = new Map<string, { meta: VariableMeta & Partial<ArgumentOption>; path: string }>()
    for (const [role, rel] of await this.specFiles(root)) {
      const text = await this.read(join(root, rel))
      if (text === undefined) continue
      const result = readArgumentSpecs(text)
      if (!result.ok) {
        problems.push({ path: rel, message: result.error })
        continue
      }
      for (const [name, option] of result.value) {
        // A role's own option wins over the same name in another role; the first role (by name) keeps it.
        if (!meta.has(`${role}\n${name}`)) meta.set(`${role}\n${name}`, { meta: option, path: rel })
      }
    }
    const vars = new Map<string, { meta: VariableMeta; path: string }>()
    const varsText = await this.read(join(root, VARIABLES_FILE))
    if (varsText !== undefined) {
      const result = readVariablesFile(varsText)
      if (result.ok)
        for (const [name, entry] of result.value)
          vars.set(name, { meta: entry, path: VARIABLES_FILE })
      else problems.push({ path: VARIABLES_FILE, message: result.error })
    }

    const byName = new Map<string, { defs: ProjectModel['definitions']; usages: number }>()
    for (const definition of model.definitions) {
      const entry = byName.get(definition.name) ?? { defs: [], usages: 0 }
      entry.defs.push(definition)
      byName.set(definition.name, entry)
    }
    for (const usage of model.usages) {
      const entry = byName.get(usage.name) ?? { defs: [], usages: 0 }
      entry.usages++
      byName.set(usage.name, entry)
    }
    // Documented names no file defines are kept: they are a stale description, or a variable an include brings.
    for (const key of meta.keys()) {
      const name = key.slice(key.indexOf('\n') + 1)
      if (!byName.has(name)) byName.set(name, { defs: [], usages: 0 })
    }
    for (const name of vars.keys()) if (!byName.has(name)) byName.set(name, { defs: [], usages: 0 })

    const entries: LibraryEntry[] = []
    for (const [name, { defs, usages }] of byName) {
      const roles = [
        ...new Set(defs.flatMap((d) => (d.scope.kind === 'role' ? [d.scope.name] : []))),
      ].sort()
      for (const key of meta.keys()) {
        if (key.slice(key.indexOf('\n') + 1) === name) {
          const role = key.slice(0, key.indexOf('\n'))
          if (!roles.includes(role)) roles.push(role)
        }
      }
      roles.sort()
      const inventory = defs.some((d) => ['all', 'group', 'host'].includes(d.scope.kind))
      const onlyRoles = defs.length > 0 && defs.every((d) => d.scope.kind === 'role')
      const kind: LibraryEntry['kind'] = inventory
        ? 'inventory'
        : onlyRoles || (defs.length === 0 && roles.length > 0)
          ? 'role'
          : 'other'

      // Where the description is written is where it is read first: the role's argument_specs when
      // only that role defines the variable, else docs/variables.yml. What another file says is the
      // fallback, so an existing description still shows.
      let chosen: { meta: VariableMeta & Partial<ArgumentOption>; path: string } | undefined
      if (kind === 'role' && roles.length === 1) chosen = meta.get(`${roles[0]}\n${name}`)
      else chosen = vars.get(name)
      chosen ??= vars.get(name)
      for (const role of roles) chosen ??= meta.get(`${role}\n${name}`)

      const doc = Object.hasOwn(docs, name) ? docs[name] : undefined
      const entry: LibraryEntry = {
        name,
        kind,
        roles,
        description: chosen?.meta.description ?? '',
        documented: (chosen?.meta.description ?? '') !== '' || doc !== undefined,
        definitions: defs.length,
        usages,
        uncertain: defs.some((d) => d.certainty === 'dynamic'),
      }
      if (chosen?.meta.type) entry.type = chosen.meta.type
      if (chosen?.meta.example !== undefined) entry.example = chosen.meta.example
      if (chosen?.meta.default !== undefined) entry.default = chosen.meta.default
      if (chosen) entry.descriptionPath = chosen.path
      if (doc) entry.docComment = doc.markdown
      entries.push(entry)
    }
    entries.sort((a, b) => a.name.localeCompare(b.name))
    return { entries, problems }
  }

  /**
   * Writes the description to where it belongs. `expected` is what the file held when the user
   * began (its text), so a change made meanwhile is not overwritten.
   */
  async setDescription(name: string, input: VariableMetaInput): Promise<SetDescriptionResult> {
    if (name === '' || name.length > 256)
      return { status: 'invalid', message: 'That is not a variable name.' }
    const root = await this.root()
    const library = await this.list()
    const current = library.entries.find((entry) => entry.name === name)

    try {
      // Only one role defines it: its argument_specs; every other variable: docs/variables.yml.
      if (current?.kind === 'role' && current.roles.length === 1) {
        const role = current.roles[0]!
        const files = await this.specFiles(root)
        const rel = files.get(role) ?? `roles/${role}/meta/argument_specs.yml`
        const existing = await this.read(join(root, rel))
        const base =
          existing ?? 'argument_specs:\n  main:\n    short_description: ""\n    options: {}\n'
        const entryPoint = firstEntryPoint(base)
        await this.write(root, rel, writeArgumentSpecMeta(base, entryPoint, name, input))
        return { status: 'ok', path: rel }
      }
      const existing = await this.read(join(root, VARIABLES_FILE))
      await this.write(root, VARIABLES_FILE, writeVariableMeta(existing ?? '', name, input))
      return { status: 'ok', path: VARIABLES_FILE }
    } catch (error) {
      return { status: 'invalid', message: error instanceof Error ? error.message : String(error) }
    }
  }

  private async write(root: string, rel: string, text: string): Promise<void> {
    const target = join(root, rel)
    await mkdir(dirname(target), { recursive: true })
    const temp = `${target}.playwerk-${process.pid}.tmp`
    await writeFile(temp, text, { mode: 0o644 })
    await rename(temp, target)
  }
}
