import { levelOf } from '../project-model/precedence-table'
import type { ProjectModel, VarDefinition } from '../project-model/types'

/*
 * The clean-up report (M5-01): things in a project that are left over. Pure: it gets the variable
 * model and the files and finds, it changes nothing.
 *
 * The rule that matters: something is only called "unused" when that is certain. Whatever could
 * be reached in a way this analysis cannot see (a name built with Jinja, `lookup('vars', …)`, a
 * role that other projects use, a template picked by a computed path) is reported as "not certain",
 * never as unused. A finding says why.
 */

export const CLEANUP_KINDS = [
  'unused-variable',
  'undefined-variable',
  'redundant-definition',
  'unused-role',
  'unused-template',
  'unused-file',
] as const

export type CleanupKind = (typeof CLEANUP_KINDS)[number]

export type CleanupReason =
  /** Nothing in the project reads the variable. */
  | 'no-use'
  /** A role's `defaults`: the role may be used from elsewhere. */
  | 'role-interface'
  /** The project reaches variables by a computed name somewhere. */
  | 'dynamic-access'
  /** Read, but defined nowhere in the files: may come from `-e`, facts or a `loop_var`. */
  | 'no-definition'
  /** Read, and the project has encrypted files whose names are not known (the vault is locked). */
  | 'encrypted-files'
  /** The same value is already set for a wider scope. */
  | 'same-value'
  /** No file of the project names it. */
  | 'no-reference'
  /** The project picks roles or files by a computed name somewhere. */
  | 'dynamic-reference'

export interface CleanupFinding {
  /** Stable for the same finding: kind, name and place. */
  id: string
  kind: CleanupKind
  certainty: 'sure' | 'unsure'
  reason: CleanupReason
  /** Relative to the project. */
  path: string
  line?: number
  /** The variable or role name. */
  name?: string
  /** More about it: where the covering definition is, how many places. */
  detail?: string
}

/** An exception the user made, kept in the repository (`.playwerk/project.json`). */
export interface CleanupIgnore {
  kind: CleanupKind
  /** The variable or role; a finding with this kind and name is left out. */
  name?: string
  /** A file or folder; with a name only that place, without one everything there. */
  path?: string
  reason: string
}

/** Whether an exception covers a finding. */
export function isIgnored(finding: CleanupFinding, ignore: readonly CleanupIgnore[]): boolean {
  return ignore.some(
    (entry) =>
      entry.kind === finding.kind &&
      (entry.name === undefined || entry.name === finding.name) &&
      (entry.path === undefined || entry.path === finding.path),
  )
}

/** What the window gets: the findings, the exceptions, and whether the project was bigger than what is looked at. */
export interface CleanupReport {
  findings: CleanupFinding[]
  /** The exceptions that are in force, so they can be shown and taken back. */
  ignored: CleanupIgnore[]
  incomplete: boolean
}

export interface CleanupFile {
  /** Relative to the project, with `/`. */
  path: string
  /** The text, for YAML and templates; left out for everything else. */
  text?: string
}

export interface CleanupInput {
  model: ProjectModel
  files: CleanupFile[]
}

/** Names that Ansible provides or reads itself: never "undefined", never "unused". */
const RESERVED =
  /^(ansible_.*|inventory_hostname(_short)?|group_names|groups|hostvars|play_hosts|ansible_play_.*|item|loop|omit|role_path|role_name|playbook_dir|inventory_dir|inventory_file|environment|vars|lookup|query|ansible)$/

export const isReserved = (name: string): boolean => RESERVED.test(name)

const YAML = /\.ya?ml$/i
const TEMPLATE_OR_YAML = /\.(ya?ml|j2|jinja2?|tpl)$/i

/** The project reaches variables by a name made at run time somewhere. */
const DYNAMIC_ACCESS =
  /lookup\(\s*['"](?:vars|varnames|ansible\.builtin\.vars|ansible\.builtin\.varnames)['"]|query\(\s*['"](?:vars|varnames)['"]|\bvars\s*\[|\bhostvars\s*\[[^\]]*\]\s*\[|\bhostvars\s*\[[^\]]*\{\{|\bvars\s*\|\s*(?:dict2items|list)/

export function hasDynamicAccess(files: readonly CleanupFile[]): boolean {
  return files.some((file) => file.text !== undefined && DYNAMIC_ACCESS.test(file.text))
}

/** A role or a file is picked by a name computed at run time somewhere. */
const DYNAMIC_REFERENCE =
  /(?:include_role|import_role)\s*:\s*\n(?:\s+\w+:.*\n)*?\s+name\s*:\s*[^\n]*\{\{|\bsrc\s*:\s*[^\n]*\{\{|\bfileglob\b|with_fileglob|\bwith_first_found\b|first_found|\bwith_template\b|\broles\s*:\s*\n(?:\s*-[^\n]*\n)*?\s*-\s*['"]?\{\{/

export function hasDynamicReference(files: readonly CleanupFile[]): boolean {
  return files.some((file) => file.text !== undefined && DYNAMIC_REFERENCE.test(file.text))
}

const unquote = (value: string): string => value.trim().replace(/^(["'])(.*)\1$/, '$2')

const place = (definition: VarDefinition): string => `${definition.path}:${definition.line}`

/* ---------- variables ---------- */

function unusedVariables(model: ProjectModel, dynamicAccess: boolean): CleanupFinding[] {
  const used = new Set(model.usages.map((usage) => usage.name))
  const byName = new Map<string, VarDefinition[]>()
  for (const definition of model.definitions) {
    byName.set(definition.name, [...(byName.get(definition.name) ?? []), definition])
  }
  const out: CleanupFinding[] = []
  for (const [name, definitions] of byName) {
    if (used.has(name) || isReserved(name)) continue
    // A value that only a run knows (`set_fact`, `register`) is not what the user wrote: not reported.
    const written = definitions.filter((definition) => definition.certainty !== 'dynamic')
    if (written.length === 0) continue
    const first = written[0]!
    const roleDefaults = written.some((definition) => definition.source === 'role-defaults')
    const reason: CleanupReason = dynamicAccess
      ? 'dynamic-access'
      : roleDefaults
        ? 'role-interface'
        : 'no-use'
    out.push({
      id: `unused-variable|${name}|${first.path}`,
      kind: 'unused-variable',
      certainty: reason === 'no-use' ? 'sure' : 'unsure',
      reason,
      path: first.path,
      line: first.line,
      name,
      ...(written.length > 1 && { detail: String(written.length) }),
    })
  }
  return out
}

function undefinedVariables(model: ProjectModel): CleanupFinding[] {
  const defined = new Set(model.definitions.map((definition) => definition.name))
  const seen = new Map<string, { path: string; line: number; count: number }>()
  for (const usage of model.usages) {
    if (defined.has(usage.name) || isReserved(usage.name)) continue
    const known = seen.get(usage.name)
    if (known) known.count++
    else seen.set(usage.name, { path: usage.path, line: usage.line, count: 1 })
  }
  // Defined only at run time (`-e`, facts, a loop variable) is possible for every one of them:
  // so this is a hint, never a claim.
  return [...seen].map(([name, at]) => ({
    id: `undefined-variable|${name}|${at.path}`,
    kind: 'undefined-variable' as const,
    certainty: 'unsure' as const,
    reason: (model.encryptedFiles.length > 0
      ? 'encrypted-files'
      : 'no-definition') as CleanupReason,
    path: at.path,
    line: at.line,
    name,
    ...(at.count > 1 && { detail: String(at.count) }),
  }))
}

/** A value that is plain text, not an expression, and not encrypted. */
const plain = (definition: VarDefinition): boolean =>
  definition.certainty === 'static' && !definition.isExpression && definition.value.trim() !== ''

/** Whether `wider` sets the variable for at least everything `narrow` sets it for. */
function covers(wider: VarDefinition, narrow: VarDefinition): boolean {
  if (wider.scope.kind === 'all') return narrow.scope.kind !== 'all' || wider.path !== narrow.path
  if (wider.scope.kind === 'role' && narrow.scope.kind === 'role') {
    return wider.scope.name === narrow.scope.name
  }
  if (wider.scope.kind === 'group' && narrow.scope.kind === 'group') {
    return wider.scope.name === narrow.scope.name
  }
  return false
}

function redundantDefinitions(model: ProjectModel): CleanupFinding[] {
  const byName = new Map<string, VarDefinition[]>()
  for (const definition of model.definitions) {
    if (!plain(definition)) continue
    byName.set(definition.name, [...(byName.get(definition.name) ?? []), definition])
  }
  const out: CleanupFinding[] = []
  for (const [name, definitions] of byName) {
    if (definitions.length < 2 || isReserved(name)) continue
    for (const winner of definitions) {
      const covered = definitions.find(
        (other) =>
          other !== winner &&
          unquote(other.value) === unquote(winner.value) &&
          levelOf(other.source) < levelOf(winner.source) &&
          covers(other, winner),
      )
      if (!covered) continue
      out.push({
        id: `redundant-definition|${name}|${winner.path}:${winner.line}`,
        kind: 'redundant-definition',
        certainty: 'sure',
        reason: 'same-value',
        path: winner.path,
        line: winner.line,
        name,
        detail: place(covered),
      })
    }
  }
  return out
}

/* ---------- roles, templates, files ---------- */

const escape = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** `name` stands in `text` as a whole word: not part of a longer name or path. */
const mentions = (text: string, name: string): boolean =>
  new RegExp(`(?<![\\w.-])${escape(name)}(?![\\w-])`).test(text)

function unusedRoles(files: readonly CleanupFile[], dynamic: boolean): CleanupFinding[] {
  const names = new Set<string>()
  for (const file of files) {
    const match = /^roles\/([^/]+)\//.exec(file.path)
    if (match) names.add(match[1]!)
  }
  const out: CleanupFinding[] = []
  for (const name of names) {
    const own = `roles/${name}/`
    const referenced = files.some(
      (file) =>
        file.text !== undefined &&
        YAML.test(file.path) &&
        !file.path.startsWith(own) &&
        mentions(file.text, name),
    )
    if (referenced) continue
    out.push({
      id: `unused-role|${name}`,
      kind: 'unused-role',
      certainty: dynamic ? 'unsure' : 'sure',
      reason: dynamic ? 'dynamic-reference' : 'no-reference',
      path: `roles/${name}`,
      name,
    })
  }
  return out
}

/** Files in a `templates/` or `files/` folder (of the project or of a role) that nothing names. */
function unusedFiles(files: readonly CleanupFile[], dynamic: boolean): CleanupFinding[] {
  const out: CleanupFinding[] = []
  for (const file of files) {
    const match = /(?:^|\/)(templates|files)\/(.+)$/.exec(file.path)
    if (!match) continue
    const relative = match[2]!
    const base = relative.split('/').pop()!
    if (base.startsWith('.') || /^readme/i.test(base)) continue
    const referenced = files.some(
      (other) =>
        other !== file &&
        other.text !== undefined &&
        TEMPLATE_OR_YAML.test(other.path) &&
        (mentions(other.text, relative) || mentions(other.text, base)),
    )
    if (referenced) continue
    const kind: CleanupKind = match[1] === 'templates' ? 'unused-template' : 'unused-file'
    out.push({
      id: `${kind}|${file.path}`,
      kind,
      certainty: dynamic ? 'unsure' : 'sure',
      reason: dynamic ? 'dynamic-reference' : 'no-reference',
      path: file.path,
      name: base,
    })
  }
  return out
}

/** Everything the report has, sure ones first within each kind. */
export function analyse(input: CleanupInput): CleanupFinding[] {
  const dynamicAccess = hasDynamicAccess(input.files)
  const dynamicReference = hasDynamicReference(input.files)
  const all = [
    ...unusedVariables(input.model, dynamicAccess),
    ...undefinedVariables(input.model),
    ...redundantDefinitions(input.model),
    ...unusedRoles(input.files, dynamicReference),
    ...unusedFiles(input.files, dynamicReference),
  ]
  const order: CleanupKind[] = [
    'unused-variable',
    'undefined-variable',
    'redundant-definition',
    'unused-role',
    'unused-template',
    'unused-file',
  ]
  return all.sort(
    (a, b) =>
      order.indexOf(a.kind) - order.indexOf(b.kind) ||
      Number(b.certainty === 'sure') - Number(a.certainty === 'sure') ||
      a.path.localeCompare(b.path) ||
      (a.line ?? 0) - (b.line ?? 0),
  )
}
