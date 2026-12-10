import { parse } from 'yaml'
import { parseBlocks, type Block } from '../blocks/model'
import { parseDocComments } from '../doc-comments'
import { buildProjectModel } from '../project-model'
import type { VarDefinition } from '../project-model/types'
import { readArgumentSpecs, readVariablesFile, VARIABLES_FILE } from '../var-library'

/*
 * What the documentation export (M5-02) knows about a project, built from its files alone: roles
 * with their variables, dependencies and an example, playbooks with their plays, the inventory's
 * groups and hosts, and every variable with where it is defined. Pure: files in, data out. The
 * same code runs in the app and on the command line.
 */

export interface DocFile {
  /** Relative to the project, with `/`. */
  path: string
  text: string
}

export interface RoleVariable {
  name: string
  type: string
  /** The default, as text; empty when none is known. */
  default: string
  description: string
  required: boolean
  /** Where it is written: `argument_specs`, `defaults` or both. */
  from: Array<'argument_specs' | 'defaults'>
}

export interface RoleDoc {
  name: string
  /** One line: `galaxy_info.description` or the `short_description` of the argument spec. */
  purpose: string
  variables: RoleVariable[]
  dependencies: string[]
  /** A play that uses the role, as YAML. */
  example: string
  tasks: number
  handlers: number
}

export interface PlayDoc {
  name: string
  hosts: string
  roles: string[]
  tasks: string[]
}

export interface PlaybookDoc {
  path: string
  plays: PlayDoc[]
}

export interface InventoryGroup {
  name: string
  hosts: string[]
  children: string[]
}

export interface InventoryDoc {
  /** Inventory files that were read (YAML); others are only named. */
  files: string[]
  unreadable: string[]
  groups: InventoryGroup[]
}

export interface VariableDocEntry {
  name: string
  description: string
  type: string
  /** `#|` Markdown above the variable, the first one found. */
  docComment: string
  definitions: Array<{ path: string; line: number; scope: string; value: string }>
}

export interface ProjectDocs {
  name: string
  roles: RoleDoc[]
  playbooks: PlaybookDoc[]
  inventory: InventoryDoc
  variables: VariableDocEntry[]
}

const text = (value: unknown): string =>
  value === undefined || value === null
    ? ''
    : typeof value === 'string'
      ? value
      : JSON.stringify(value)

const lines = (value: unknown): string =>
  Array.isArray(value) ? value.map((entry) => text(entry)).join(' ') : text(value)

function safeParse(source: string | undefined): unknown {
  if (source === undefined) return undefined
  try {
    return parse(source) as unknown
  } catch {
    return undefined
  }
}

const asRecord = (value: unknown): Record<string, unknown> | undefined =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined

/** Roles are the folders directly in `roles/`. */
function roleNames(files: readonly DocFile[]): string[] {
  return [
    ...new Set(
      files.flatMap((file) => {
        const match = /^roles\/([^/]+)\//.exec(file.path)
        return match ? [match[1]!] : []
      }),
    ),
  ].sort()
}

function exampleFor(name: string, variables: RoleVariable[]): string {
  const needed = variables.filter((variable) => variable.required && variable.default === '')
  const body = needed.map((variable) => `      ${variable.name}: ${JSON.stringify('…')}`)
  return ['- hosts: all', '  roles:', `    - role: ${name}`, ...body].join('\n')
}

function buildRole(name: string, files: readonly DocFile[]): RoleDoc {
  const at = (rest: string) => files.find((file) => file.path === `roles/${name}/${rest}`)?.text
  const specText = at('meta/argument_specs.yml') ?? at('meta/argument_specs.yaml')
  const defaultsText = at('defaults/main.yml') ?? at('defaults/main.yaml')

  const options = new Map<string, RoleVariable>()
  let purpose = ''
  if (specText !== undefined) {
    const specs = readArgumentSpecs(specText)
    if (specs.ok) {
      for (const [variable, option] of specs.value) {
        options.set(variable, {
          name: variable,
          type: option.type ?? '',
          default: option.default ?? '',
          description: option.description,
          required: option.required,
          from: ['argument_specs'],
        })
      }
    }
    const parsed = asRecord(asRecord(safeParse(specText))?.['argument_specs'])
    const first = asRecord(parsed ? Object.values(parsed)[0] : undefined)
    purpose = lines(first?.['short_description'])
  }

  if (defaultsText !== undefined) {
    const defaults = asRecord(safeParse(defaultsText)) ?? {}
    const docs = new Map(parseDocComments(defaultsText).map((block) => [block.key, block.markdown]))
    for (const [variable, value] of Object.entries(defaults)) {
      const known = options.get(variable)
      if (known) {
        if (known.default === '') known.default = text(value)
        if (known.description === '') known.description = firstLine(docs.get(variable))
        known.from.push('defaults')
      } else {
        options.set(variable, {
          name: variable,
          type: '',
          default: text(value),
          description: firstLine(docs.get(variable)),
          required: false,
          from: ['defaults'],
        })
      }
    }
  }

  const meta = asRecord(safeParse(at('meta/main.yml') ?? at('meta/main.yaml')))
  if (purpose === '') purpose = lines(asRecord(meta?.['galaxy_info'])?.['description'])
  const dependencies = (Array.isArray(meta?.['dependencies']) ? meta['dependencies'] : []).flatMap(
    (entry): string[] => {
      if (typeof entry === 'string') return [entry]
      const record = asRecord(entry)
      const named = record?.['role'] ?? record?.['name']
      return typeof named === 'string' ? [named] : []
    },
  )

  const count = (rest: string) => {
    const parsed = safeParse(at(rest) ?? at(rest.replace('.yml', '.yaml')))
    return Array.isArray(parsed) ? parsed.length : 0
  }
  const variables = [...options.values()].sort((a, b) => a.name.localeCompare(b.name))
  return {
    name,
    purpose,
    variables,
    dependencies,
    example: exampleFor(name, variables),
    tasks: count('tasks/main.yml'),
    handlers: count('handlers/main.yml'),
  }
}

const firstLine = (markdown: string | undefined): string =>
  (markdown ?? '')
    .split('\n')
    .find((line) => line.trim() !== '')
    ?.trim() ?? ''

function playsOf(files: readonly DocFile[]): PlaybookDoc[] {
  const out: PlaybookDoc[] = []
  for (const file of files) {
    // Playbooks stand at the top of the project or in `playbooks/`.
    if (!/^(?:playbooks\/)?[^/]+\.ya?ml$/.test(file.path)) continue
    const parsed = parseBlocks(file.text)
    const plays = parsed.blocks.filter((block) => block.type === 'play')
    if (parsed.error || plays.length === 0) continue
    const parsedYaml = safeParse(file.text)
    const raw = Array.isArray(parsedYaml) ? parsedYaml : []
    out.push({
      path: file.path,
      plays: plays.map((play, index) => {
        const data = asRecord(raw[play.path[0] as number]) ?? asRecord(raw[index]) ?? {}
        return {
          name: play.name ?? '',
          hosts: lines(data['hosts']),
          roles: (Array.isArray(data['roles']) ? data['roles'] : []).flatMap((entry): string[] => {
            if (typeof entry === 'string') return [entry]
            const record = asRecord(entry)
            const named = record?.['role'] ?? record?.['name']
            return typeof named === 'string' ? [named] : []
          }),
          tasks: taskNames(play),
        }
      }),
    })
  }
  return out.sort((a, b) => a.path.localeCompare(b.path))
}

function taskNames(play: Block): string[] {
  const names: string[] = []
  const walk = (block: Block) => {
    for (const section of block.sections) {
      for (const inner of section.blocks) {
        if (inner.type === 'task' || inner.type === 'include' || inner.type === 'handler') {
          names.push(inner.name ?? inner.module ?? '')
        }
        walk(inner)
      }
    }
  }
  walk(play)
  return names.filter((name) => name !== '')
}

function inventoryOf(files: readonly DocFile[]): InventoryDoc {
  const doc: InventoryDoc = { files: [], unreadable: [], groups: [] }
  const groups = new Map<string, InventoryGroup>()
  const group = (name: string) => {
    let entry = groups.get(name)
    if (!entry) groups.set(name, (entry = { name, hosts: [], children: [] }))
    return entry
  }
  const visit = (name: string, value: unknown, depth: number) => {
    const record = asRecord(value)
    if (!record || depth > 30) return
    const entry = group(name)
    for (const host of Object.keys(asRecord(record['hosts']) ?? {})) {
      if (!entry.hosts.includes(host)) entry.hosts.push(host)
    }
    const children = asRecord(record['children']) ?? {}
    for (const child of Object.keys(children)) {
      if (!entry.children.includes(child)) entry.children.push(child)
      visit(child, children[child], depth + 1)
    }
  }
  for (const file of files) {
    if (
      !/^inventor(?:y|ies)\/[^/]+\.ya?ml$/.test(file.path) &&
      !/^(?:hosts|inventory)\.ya?ml$/.test(file.path)
    )
      continue
    const parsed = asRecord(safeParse(file.text))
    if (!parsed) {
      doc.unreadable.push(file.path)
      continue
    }
    doc.files.push(file.path)
    for (const [name, value] of Object.entries(parsed)) visit(name, value, 0)
  }
  for (const file of files) {
    if (
      /^inventor(?:y|ies)\/[^/]+$/.test(file.path) &&
      !/\.ya?ml$/.test(file.path) &&
      !/group_vars|host_vars/.test(file.path)
    ) {
      doc.unreadable.push(file.path)
    }
  }
  doc.groups = [...groups.values()].sort((a, b) => a.name.localeCompare(b.name))
  for (const entry of doc.groups) {
    entry.hosts.sort()
    entry.children.sort()
  }
  return doc
}

const scopeText = (definition: VarDefinition): string => {
  const scope = definition.scope
  switch (scope.kind) {
    case 'all':
      return 'all'
    case 'group':
    case 'host':
    case 'role':
      return `${scope.kind} ${scope.name}`
    case 'play':
      return `play ${scope.play}`
    case 'block':
    case 'task':
      return scope.kind
  }
}

/** The documentation data of a project, from its files. */
export function buildProjectDocs(name: string, files: readonly DocFile[]): ProjectDocs {
  const model = buildProjectModel(
    files.filter((file) => /\.(ya?ml|j2)$/.test(file.path)),
    { inventorySources: ['inventory', 'inventories'] },
  )
  const library = readVariablesFile(files.find((file) => file.path === VARIABLES_FILE)?.text ?? '')
  const described = library.ok ? library.value : new Map()

  const comments = new Map<string, string>()
  for (const file of files) {
    if (!/\.ya?ml$/.test(file.path)) continue
    for (const block of parseDocComments(file.text)) {
      if (!comments.has(block.key)) comments.set(block.key, block.markdown)
    }
  }

  const byName = new Map<string, VarDefinition[]>()
  for (const definition of model.definitions) {
    byName.set(definition.name, [...(byName.get(definition.name) ?? []), definition])
  }
  const variables: VariableDocEntry[] = [...byName]
    .map(([variable, definitions]) => {
      const meta = described.get(variable)
      return {
        name: variable,
        description: meta?.description ?? '',
        type: meta?.type ?? '',
        docComment: comments.get(variable) ?? '',
        definitions: definitions.map((definition) => ({
          path: definition.path,
          line: definition.line,
          scope: scopeText(definition),
          // An encrypted value has none to show; neither does one that only a run knows.
          value: definition.certainty === 'static' ? definition.value : '',
        })),
      }
    })
    .sort((a, b) => a.name.localeCompare(b.name))

  return {
    name,
    roles: roleNames(files).map((role) => buildRole(role, files)),
    playbooks: playsOf(files),
    inventory: inventoryOf(files),
    variables,
  }
}
