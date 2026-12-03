import { isMap, isScalar, parseDocument, type Document, type YAMLMap } from 'yaml'

/*
 * The variable library's two places for a description (DECISIONS.md: one description per
 * variable): `meta/argument_specs.yml` of a role for its variables, `docs/variables.yml` for the
 * rest. Pure functions on text; writing keeps comments and the layout of everything else.
 *
 * `docs/variables.yml`:
 *
 *   variables:
 *     http_port:
 *       description: Port the web server listens on.
 *       type: int
 *       example: 8080
 */

export interface VariableMeta {
  description: string
  type?: string
  example?: string
}

/** What a user may enter. A type or example that is left out stays as it is; an empty one removes it. */
export interface VariableMetaInput {
  description: string
  type?: string | undefined
  example?: string | undefined
}

export const VARIABLES_FILE = 'docs/variables.yml'
export const MAX_DESCRIPTION = 4000

export type ReadResult<T> = { ok: true; value: T } | { ok: false; error: string }

function load(text: string): Document.Parsed | { error: string } {
  const doc = parseDocument(text, { prettyErrors: false })
  if (doc.errors.length > 0) return { error: doc.errors[0]!.message.split('\n')[0]! }
  return doc
}

/** A description is a string, or (in argument_specs) a list of strings that is read as paragraphs. */
function descriptionOf(value: unknown): string {
  if (typeof value === 'string') return value.trim()
  if (Array.isArray(value))
    return value
      .filter((v) => typeof v === 'string')
      .join('\n')
      .trim()
  return ''
}

function textOf(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined
  if (typeof value === 'string') return value
  return JSON.stringify(value)
}

function metaFrom(entry: unknown): VariableMeta | undefined {
  if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) return undefined
  const map = entry as Record<string, unknown>
  const meta: VariableMeta = { description: descriptionOf(map['description']) }
  const type = textOf(map['type'])
  if (type) meta.type = type
  const example = textOf(map['example'])
  if (example !== undefined) meta.example = example
  return meta
}

/** The variables described in `docs/variables.yml`, by name. */
export function readVariablesFile(text: string): ReadResult<Map<string, VariableMeta>> {
  const doc = load(text)
  if ('error' in doc) return { ok: false, error: doc.error }
  const found = new Map<string, VariableMeta>()
  const section = doc.get('variables') as unknown
  const plain =
    section && typeof section === 'object'
      ? (doc.toJS() as { variables?: unknown }).variables
      : undefined
  if (plain && typeof plain === 'object' && !Array.isArray(plain)) {
    for (const [name, entry] of Object.entries(plain as Record<string, unknown>)) {
      const meta = metaFrom(entry)
      if (meta) found.set(name, meta)
    }
  }
  return { ok: true, value: found }
}

/** One option of a role's entry point. */
export interface ArgumentOption extends VariableMeta {
  entryPoint: string
  required: boolean
  default?: string
}

/** The options described in a role's `meta/argument_specs.yml`, by variable name (first entry point wins). */
export function readArgumentSpecs(text: string): ReadResult<Map<string, ArgumentOption>> {
  const doc = load(text)
  if ('error' in doc) return { ok: false, error: doc.error }
  const found = new Map<string, ArgumentOption>()
  const specs = (doc.toJS() as { argument_specs?: unknown } | null)?.argument_specs
  if (specs && typeof specs === 'object' && !Array.isArray(specs)) {
    for (const [entryPoint, spec] of Object.entries(specs as Record<string, unknown>)) {
      const options = (spec as { options?: unknown } | null)?.options
      if (!options || typeof options !== 'object' || Array.isArray(options)) continue
      for (const [name, option] of Object.entries(options as Record<string, unknown>)) {
        if (found.has(name)) continue
        const meta = metaFrom(option)
        if (!meta) continue
        const record = option as Record<string, unknown>
        const entry: ArgumentOption = {
          ...meta,
          entryPoint,
          required: record['required'] === true,
        }
        const def = textOf(record['default'])
        if (def !== undefined) entry.default = def
        found.set(name, entry)
      }
    }
  }
  return { ok: true, value: found }
}

function ensureMap(doc: Document, parent: YAMLMap | Document, key: string): YAMLMap {
  const existing = parent.get(key, true)
  if (isMap(existing)) return existing
  const created = doc.createNode({}) as YAMLMap
  parent.set(key, created)
  return created
}

/** Sets or removes one scalar entry of a map without touching its neighbours. */
function setScalar(map: YAMLMap, key: string, value: string | undefined): void {
  // Left out (undefined) means: leave as it is. Empty means: remove.
  if (value === undefined) return
  if (value.trim() === '') {
    map.delete(key)
    return
  }
  const existing = map.get(key, true)
  if (isScalar(existing)) existing.value = value
  else map.set(key, value)
}

function applyMeta(doc: Document, entry: YAMLMap, input: VariableMetaInput, withExample: boolean) {
  // A list description of argument_specs is replaced by the text; a plain string keeps its place.
  const description = input.description.trim()
  const current = entry.get('description', true)
  if (isScalar(current)) current.value = description
  else entry.set('description', description)
  setScalar(entry, 'type', input.type?.trim())
  if (withExample) {
    const example = input.example
    if (example === undefined) {
      // Left out: leave as it is.
    } else if (example.trim() === '') entry.delete('example')
    else entry.set('example', doc.createNode(parseScalar(example.trim())))
  }
}

/** `8080` is a number, `true` a boolean, anything else the text: the way a person writes an example. */
function parseScalar(text: string): unknown {
  if (/^-?\d+(\.\d+)?$/.test(text)) return Number(text)
  if (text === 'true') return true
  if (text === 'false') return false
  return text
}

function check(input: VariableMetaInput): void {
  if (input.description.length > MAX_DESCRIPTION) throw new Error('The description is too long.')
}

/**
 * `docs/variables.yml` with the variable's entry set. Creates the file's structure when the text is
 * empty. Throws when the text is not YAML or not the expected shape.
 */
export function writeVariableMeta(text: string, name: string, input: VariableMetaInput): string {
  check(input)
  const doc = text.trim() === '' ? parseDocument('') : load(text)
  if ('error' in doc) throw new Error(doc.error)
  if (doc.contents !== null && !isMap(doc.contents)) throw new Error('The file is not a map.')
  if (doc.contents === null)
    doc.contents = doc.createNode({}) as unknown as Document.Parsed['contents']
  const variables = ensureMap(doc, doc, 'variables')
  const entry = ensureMap(doc, variables, name)
  applyMeta(doc, entry, input, true)
  return doc.toString()
}

/** A role's `argument_specs.yml` with the option's description (and type) set. The option must exist. */
export function writeArgumentSpecMeta(
  text: string,
  entryPoint: string,
  name: string,
  input: VariableMetaInput,
): string {
  check(input)
  const doc = load(text)
  if ('error' in doc) throw new Error(doc.error)
  const specs = doc.getIn(['argument_specs', entryPoint, 'options'], true)
  if (!isMap(specs)) throw new Error(`No entry point "${entryPoint}" with options.`)
  const option = specs.get(name, true)
  if (!isMap(option)) {
    // A new option for a variable the role defines but argument_specs does not know yet.
    const created = doc.createNode({}) as YAMLMap
    specs.set(name, created)
    applyMeta(doc, created, input, false)
    return doc.toString()
  }
  applyMeta(doc, option, input, false)
  return doc.toString()
}

/**
 * The hosts a definition's scope reaches in the inventory, as far as the files say: `all`, a group
 * (with its child groups), a host. Roles and plays depend on where they are used: undefined.
 */
export function hostsOfScope(
  scope: { kind: string; name?: string },
  inventory: {
    groups: Record<string, { children: string[]; hosts: string[] }>
    hosts: Record<string, unknown>
  },
): string[] | undefined {
  if (scope.kind === 'all') return Object.keys(inventory.hosts).sort()
  if (scope.kind === 'host')
    return scope.name !== undefined && Object.hasOwn(inventory.hosts, scope.name)
      ? [scope.name]
      : []
  if (scope.kind !== 'group' || scope.name === undefined) return undefined
  const hosts = new Set<string>()
  const seen = new Set<string>()
  const visit = (group: string): void => {
    if (seen.has(group) || !Object.hasOwn(inventory.groups, group)) return
    seen.add(group)
    const entry = inventory.groups[group]!
    for (const host of entry.hosts) hosts.add(host)
    for (const child of entry.children) visit(child)
  }
  visit(scope.name)
  return [...hosts].sort()
}

/** How a variable is documented in the library. */
export interface LibraryEntry {
  name: string
  /** `role`: only roles define it; `inventory`: group_vars, host_vars or inventory; `other`: plays, tasks or only documented. */
  kind: 'role' | 'inventory' | 'other'
  roles: string[]
  /** The one description (argument_specs or docs/variables.yml); empty when there is none. */
  description: string
  type?: string
  example?: string
  /** `default` of an argument_specs option. */
  default?: string
  /** Where the description is written, relative to the project. */
  descriptionPath?: string
  /** The `#|` Markdown above the variable in a file, when there is one. */
  docComment?: string
  /** Has a description or a `#|` comment. */
  documented: boolean
  definitions: number
  usages: number
  /** One of the definitions is only known at run time. */
  uncertain: boolean
}

export interface LibraryResult {
  entries: LibraryEntry[]
  /** Files that could not be read (a description file with a YAML error), so nothing was lost silently. */
  problems: Array<{ path: string; message: string }>
}

export type SetDescriptionResult =
  | { status: 'ok'; path: string }
  | { status: 'invalid'; message: string }
  | { status: 'changed'; path: string }

/** The first entry point of an `argument_specs.yml` (`main` when there is none). */
export function firstEntryPoint(text: string): string {
  const doc = load(text)
  if ('error' in doc) return 'main'
  const specs = doc.get('argument_specs', true)
  if (!isMap(specs)) return 'main'
  const first = specs.items[0]?.key
  return isScalar(first) && typeof first.value === 'string' ? first.value : 'main'
}
