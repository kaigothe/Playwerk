import { isMap, isScalar, isSeq, parseDocument, type Scalar } from 'yaml'
import { classifyPath, inventoryDirs } from '../project-model/classify'
import type { ModelOptions } from '../project-model/types'
import { identifiersIn, KEYWORDS, localNames, spansIn } from './expression'
import type {
  HitRole,
  RenameConflict,
  RenameHit,
  RenameKind,
  RenameNotice,
  RenamePlan,
  SourceFile,
} from './types'

const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/
/** Names Ansible sets or reads itself; renaming one breaks the connection to Ansible. */
const BUILTIN = /^(ansible_|inventory_|hostvars$|groups$|group_names$|play_|role_|omit$|item$)/
const SPECIAL_TAGS = new Set(['always', 'never', 'all', 'tagged', 'untagged'])
/** Keys whose text is an expression without `{{ }}`. */
const BARE_KEYS = /^(when|changed_when|failed_when|until|var|loop|with_\w+|that)$/
const SET_FACT = new Set(['set_fact', 'ansible.builtin.set_fact', 'ansible.legacy.set_fact'])
const TEMPLATE = /\.(j2|jinja2?|tpl)$/i
const ENCRYPTED = /^\s*\$ANSIBLE_VAULT;/

interface Raw {
  start: number
  end: number
  role: HitRole
}

interface Scan {
  hits: Raw[]
  notices: RenameNotice[]
}

const lineStarts = (text: string): number[] => {
  const starts = [0]
  for (let i = 0; i < text.length; i++) if (text[i] === '\n') starts.push(i + 1)
  return starts
}

function lineOf(starts: number[], offset: number): number {
  let low = 0
  let high = starts.length - 1
  while (low < high) {
    const mid = Math.ceil((low + high) / 2)
    if (starts[mid]! <= offset) low = mid
    else high = mid - 1
  }
  return low
}

/** The part of a scalar that is its text in the file: without quotes; nothing for block scalars. */
function textSpan(node: Scalar): { start: number; end: number } | undefined {
  const range = node.range
  if (!range || typeof node.value !== 'string') return undefined
  if (node.type === 'PLAIN') return { start: range[0], end: range[1] }
  if (node.type === 'QUOTE_DOUBLE' || node.type === 'QUOTE_SINGLE')
    return { start: range[0] + 1, end: range[1] - 1 }
  return undefined
}

/** The scalar when its text in the file is exactly `name`. */
function exactSpan(
  text: string,
  node: unknown,
  name: string,
): { start: number; end: number } | undefined {
  if (!isScalar(node) || node.value !== name) return undefined
  const span = textSpan(node)
  return span && text.slice(span.start, span.end) === name ? span : undefined
}

/** A value that is one scalar or a list of them. */
function scalarsOf(value: unknown): Scalar[] {
  if (isScalar(value)) return [value]
  if (isSeq(value)) return value.items.filter((item): item is Scalar => isScalar(item))
  return []
}

type Visit = (
  pair: { key: string | undefined; keyNode: unknown; value: unknown },
  ancestors: string[],
  root: boolean,
) => void

function walk(node: unknown, ancestors: string[], root: boolean, visit: Visit): void {
  if (isMap(node)) {
    for (const pair of node.items) {
      const key = isScalar(pair.key) ? String(pair.key.value) : undefined
      visit({ key, keyNode: pair.key, value: pair.value }, ancestors, root)
      walk(pair.value, key === undefined ? ancestors : [...ancestors, key], false, visit)
    }
  } else if (isSeq(node)) {
    for (const item of node.items) walk(item, ancestors, false, visit)
  }
}

/** Is `name` a bare-expression scalar (no braces): where do the variables in it stand? */
function bareExpression(text: string, node: Scalar, name: string, scan: Scan): void {
  const span = textSpan(node)
  if (!span) return
  const source = text.slice(span.start, span.end)
  if (source.includes('{{') || source.includes('{%')) return
  for (const ident of identifiersIn(source).idents) {
    if (ident.name === name) {
      scan.hits.push({ start: span.start + ident.start, end: span.start + ident.end, role: 'use' })
    }
  }
}

/** `{{ … }}` and `{% … %}` anywhere in the text: the uses of a variable, and names in strings. */
function jinjaUses(path: string, text: string, name: string, starts: number[], scan: Scan): void {
  const spans = spansIn(text)
  if (!spans.some((span) => span.expression.includes(name))) return
  const locals = new Set(spans.flatMap((span) => localNames(span.expression)))
  if (locals.has(name)) {
    scan.notices.push({ code: 'local', path })
    return
  }
  for (const span of spans) {
    const lineIndex = lineOf(starts, span.start)
    if (/^\s*#/.test(text.slice(starts[lineIndex]!, starts[lineIndex + 1] ?? text.length))) continue
    const { idents, literals } = identifiersIn(span.expression)
    for (const ident of idents) {
      if (ident.name === name) {
        scan.hits.push({
          start: span.start + ident.start,
          end: span.start + ident.end,
          role: 'use',
        })
      }
    }
    for (const literal of literals) {
      if (new RegExp(`(^|[^\\w])${name}([^\\w]|$)`).test(literal.text)) {
        scan.notices.push({
          code: 'dynamic',
          path,
          line: lineIndex + 1,
          detail: literal.text.slice(0, 60),
        })
      }
    }
  }
}

function variablesInYaml(
  path: string,
  text: string,
  name: string,
  options: ModelOptions,
  scan: Scan,
): void {
  const doc = parseDocument(text, { uniqueKeys: false })
  if (doc.errors.length > 0) {
    scan.notices.push({ code: 'unreadable', path })
    return
  }
  const kind = classifyPath(path, options).kind
  const varsFile = kind === 'group-vars' || kind === 'host-vars' || kind === 'role-vars-file'
  const rootIsMap = isMap(doc.contents)
  walk(doc.contents, [], true, ({ key, keyNode, value }, ancestors, root) => {
    if (key === undefined) return
    const parent = ancestors.at(-1)
    if (key === name) {
      const span = exactSpan(text, keyNode, name)
      const defines =
        parent === 'vars' ||
        (parent !== undefined && SET_FACT.has(parent)) ||
        // The top of a file of variables; a plain YAML file that is a mapping is one too.
        (root && rootIsMap && (varsFile || kind === 'yaml' || kind === 'inventory-file')) ||
        // `hosts: { web01: { variable: … } }` in a YAML inventory.
        (ancestors.length >= 2 && ancestors.at(-2) === 'hosts')
      if (
        span &&
        defines &&
        !(parent !== undefined && SET_FACT.has(parent) && key === 'cacheable')
      ) {
        scan.hits.push({ ...span, role: 'definition' })
      }
    }
    if (key === 'register' || key === 'loop_var' || key === 'index_var') {
      const span = exactSpan(text, value, name)
      if (span) scan.hits.push({ ...span, role: key === 'register' ? 'register' : 'loop-var' })
    }
    // `vars_prompt: - name: x`: the answer is stored in the variable.
    if (key === 'name' && ancestors.includes('vars_prompt')) {
      const span = exactSpan(text, value, name)
      if (span) scan.hits.push({ ...span, role: 'definition' })
    }
    if (BARE_KEYS.test(key)) {
      for (const scalar of scalarsOf(value)) bareExpression(text, scalar, name, scan)
    }
  })
}

/** `[group:vars]` lines and `host key=value` lines of an INI inventory. */
function variablesInIni(text: string, name: string, scan: Scan): void {
  let section = ''
  let offset = 0
  for (const line of text.split('\n')) {
    const header = /^\s*\[([^\]]+)\]/.exec(line)
    if (header) section = header[1]!
    else if (!/^\s*([#;]|$)/.test(line)) {
      const inVars = section.endsWith(':vars')
      const pattern = inVars ? /^(\s*)([A-Za-z_]\w*)(\s*=)/g : /(^|\s)([A-Za-z_]\w*)=/g
      for (const match of line.matchAll(pattern)) {
        if (match[2] === name && (inVars || !section.endsWith(':children'))) {
          const start = offset + match.index + match[1]!.length
          scan.hits.push({ start, end: start + name.length, role: 'definition' })
        }
      }
    }
    offset += line.length + 1
  }
}

function handlersInYaml(path: string, text: string, name: string, scan: Scan): void {
  const doc = parseDocument(text, { uniqueKeys: false })
  if (doc.errors.length > 0) {
    scan.notices.push({ code: 'unreadable', path })
    return
  }
  const handlerFile = /(^|\/)handlers\/[^/]+\.ya?ml$/.test(path)
  const mark = (node: Scalar, role: HitRole, key: string) => {
    const span = exactSpan(text, node, name)
    if (span) scan.hits.push({ ...span, role })
    else if (
      typeof node.value === 'string' &&
      node.value.includes('{{') &&
      node.value.includes(name)
    )
      scan.notices.push({ code: 'templated', path, detail: `${key}: ${node.value}` })
  }
  walk(doc.contents, [], true, ({ key, value }, ancestors) => {
    if (key === undefined) return
    if (key === 'name' && (handlerFile || ancestors.includes('handlers'))) {
      if (isScalar(value)) mark(value, 'handler', key)
    } else if (key === 'listen' || key === 'notify') {
      for (const scalar of scalarsOf(value))
        mark(scalar, key === 'listen' ? 'listen' : 'notify', key)
    }
  })
}

function tagsInYaml(path: string, text: string, name: string, scan: Scan): void {
  const doc = parseDocument(text, { uniqueKeys: false })
  if (doc.errors.length > 0) {
    scan.notices.push({ code: 'unreadable', path })
    return
  }
  walk(doc.contents, [], true, ({ key, value }) => {
    if (key !== 'tags') return
    for (const scalar of scalarsOf(value)) {
      const span = textSpan(scalar)
      if (!span) continue
      // `tags: a, b` is one string with several tags.
      let at = span.start
      for (const part of text.slice(span.start, span.end).split(',')) {
        const lead = part.length - part.trimStart().length
        if (part.trim() === name) {
          scan.hits.push({ start: at + lead, end: at + lead + name.length, role: 'tag' })
        }
        at += part.length + 1
      }
    }
  })
}

const isYaml = (path: string): boolean => /\.ya?ml$/i.test(path)

function isInventoryText(path: string, options: ModelOptions): boolean {
  if (isYaml(path) || TEMPLATE.test(path)) return false
  return (
    options.inventorySources.includes(path) ||
    (/\.(ini|cfg)$/i.test(path) === false &&
      !/\.[a-z0-9]+$/i.test(path) &&
      inventoryDirs(options.inventorySources).some(
        (dir) => dir !== '' && path.startsWith(`${dir}/`),
      ))
  )
}

/** Everything a name stands for in the files: its places and what cannot be followed. */
export function findPlaces(
  kind: RenameKind,
  name: string,
  files: readonly SourceFile[],
  options: ModelOptions,
): { hits: RenameHit[]; notices: RenameNotice[] } {
  const hits = new Map<string, RenameHit>()
  const notices: RenameNotice[] = []
  for (const file of files) {
    if (ENCRYPTED.test(file.text)) {
      notices.push({ code: 'encrypted', path: file.path })
      continue
    }
    if (!file.text.includes(name)) continue
    const scan: Scan = { hits: [], notices: [] }
    const starts = lineStarts(file.text)
    const yaml = isYaml(file.path)
    if (kind === 'variable') {
      if (yaml) variablesInYaml(file.path, file.text, name, options, scan)
      else if (isInventoryText(file.path, options)) variablesInIni(file.text, name, scan)
      if (yaml || TEMPLATE.test(file.path)) jinjaUses(file.path, file.text, name, starts, scan)
    } else if (yaml) {
      if (kind === 'handler') handlersInYaml(file.path, file.text, name, scan)
      else tagsInYaml(file.path, file.text, name, scan)
    }
    notices.push(...scan.notices)
    for (const raw of scan.hits) {
      const index = lineOf(starts, raw.start)
      const lineStart = starts[index]!
      const id = `${file.path}:${raw.start}`
      if (hits.has(id)) continue
      hits.set(id, {
        id,
        path: file.path,
        line: index + 1,
        column: raw.start - lineStart + 1,
        start: raw.start,
        length: raw.end - raw.start,
        role: raw.role,
        context: file.text
          .slice(lineStart, starts[index + 1] ?? file.text.length)
          .replace(/\r?\n$/, ''),
      })
    }
  }
  return {
    hits: [...hits.values()].sort((a, b) => a.path.localeCompare(b.path) || a.start - b.start),
    notices,
  }
}

const DEFINING: Record<RenameKind, ReadonlySet<HitRole>> = {
  variable: new Set<HitRole>(['definition', 'register', 'loop-var']),
  handler: new Set<HitRole>(['handler', 'listen']),
  tag: new Set<HitRole>(['tag']),
}

/** Can this be a new name? Anything else is shown to the user as the reason. */
export function checkName(kind: RenameKind, from: string, to: string): RenamePlan['error'] {
  if (to === '') return 'empty'
  if (to === from) return 'same'
  if (kind === 'variable') {
    if (!IDENTIFIER.test(to)) return 'invalid'
    if (KEYWORDS.has(to) || to === 'item') return 'reserved'
  } else if (kind === 'tag') {
    if (!/^[\w.-]+$/.test(to)) return 'invalid'
    if (SPECIAL_TAGS.has(to)) return 'reserved'
  } else if (/[\r\n]/.test(to) || to !== to.trim()) return 'invalid'
  return undefined
}

/** What renaming `from` to `to` would change, with the reasons not to. Reads nothing: the files are given. */
export function planRename(
  kind: RenameKind,
  from: string,
  to: string,
  files: readonly SourceFile[],
  options: ModelOptions,
): RenamePlan {
  const plan: RenamePlan = { kind, from, to, hits: [], conflicts: [], notices: [] }
  const error = checkName(kind, from, to)
  if (error) return { ...plan, error }
  const found = findPlaces(kind, from, files, options)
  plan.hits = found.hits
  plan.notices = found.notices
  if (kind === 'variable' && BUILTIN.test(from))
    plan.notices.push({ code: 'builtin', detail: from })
  if (kind === 'tag' && SPECIAL_TAGS.has(from))
    plan.notices.push({ code: 'special-tag', detail: from })

  // The new name is taken: renaming would merge two things.
  const existing = findPlaces(kind, to, files, options).hits
  const defines = existing.filter((hit) => DEFINING[kind].has(hit.role))
  const present = defines.length > 0 ? defines : existing
  if (present.length > 0) {
    const conflict: RenameConflict = {
      code: defines.length > 0 ? 'exists' : 'used',
      count: present.length,
      files: new Set(present.map((hit) => hit.path)).size,
    }
    plan.conflicts.push(conflict)
  }
  return plan
}

/** The text with the given places renamed. The places must be those of this very text. */
export function applyHits(text: string, hits: readonly RenameHit[], to: string): string {
  let out = text
  for (const hit of [...hits].sort((a, b) => b.start - a.start)) {
    out = out.slice(0, hit.start) + to + out.slice(hit.start + hit.length)
  }
  return out
}
