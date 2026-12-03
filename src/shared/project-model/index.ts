import { classifyPath } from './classify'
import { inventoryDefinitions } from './inventory-yaml'
import { jinjaSpans, localsIn, namesInExpression } from './jinja'
import { looksLikePlaybook, playbookResult, type PlaybookResult } from './playbook'
import type { ModelOptions, ProjectModel, UsageContext, VarDefinition, VarUsage } from './types'
import { definitionsOfMap } from './vars-map'
import { asMap, isParsed, parseYaml, type Parsed } from './yaml-util'

export type {
  ModelOptions,
  ProjectModel,
  UsageContext,
  VarDefinition,
  VarScope,
  VarUsage,
} from './types'
export { PRECEDENCE_TABLE, levelOf, titleOf, type PrecedenceId } from './precedence-table'

/** One file's share of the model, kept until the file changes. */
interface FileAnalysis {
  text: string
  parsed: Parsed | undefined
  /** Definitions that stand in this file by their place alone (group_vars, roles, an inventory, a playbook). */
  definitions: VarDefinition[]
  usages: VarUsage[]
  playbook: PlaybookResult | undefined
  problem: string | undefined
  encrypted: boolean
}

const ENCRYPTED = /^\s*\$ANSIBLE_VAULT;/

/** Where `{{ … }}` and `{% … %}` stand, with the line, as uses of variables. */
export function usagesInText(path: string, text: string, context: UsageContext): VarUsage[] {
  const usages: VarUsage[] = []
  // A comment line does not use anything.
  const lines = text.split('\n')
  const starts: number[] = []
  let offset = 0
  for (const line of lines) {
    starts.push(offset)
    offset += line.length + 1
  }
  const lineAt = (position: number): number => {
    let low = 0
    let high = starts.length - 1
    while (low < high) {
      const mid = Math.ceil((low + high) / 2)
      if (starts[mid]! <= position) low = mid
      else high = mid - 1
    }
    return low
  }
  const spans = jinjaSpans(text)
  // The names a loop or `set` makes up count for the whole text, not only for their own span.
  const locals = new Set(spans.flatMap((span) => localsIn(span.expression)))
  for (const span of spans) {
    const index = lineAt(span.offset)
    if (/^\s*#/.test(lines[index]!)) continue
    for (const name of namesInExpression(span.expression, locals)) {
      usages.push({ name, path, line: index + 1, context })
    }
  }
  return usages
}

/** Reads one file: what it defines by its place, what it uses. */
export function analyzeFile(path: string, text: string, options: ModelOptions): FileAnalysis {
  const kind = classifyPath(path, options)
  const empty = {
    text,
    parsed: undefined,
    definitions: [],
    usages: [],
    playbook: undefined,
    problem: undefined,
    encrypted: false,
  }
  if (kind.kind === 'other') return empty
  if (kind.kind === 'template') return { ...empty, usages: usagesInText(path, text, 'template') }
  if (ENCRYPTED.test(text)) return { ...empty, encrypted: true }

  const parsed = parseYaml(text)
  if (!isParsed(parsed)) return { ...empty, problem: parsed.error }

  const map = asMap(parsed.doc.contents)
  let definitions: VarDefinition[] = []
  let playbook: PlaybookResult | undefined

  if (kind.kind === 'group-vars' && map) {
    const source =
      kind.group === 'all'
        ? kind.place === 'inventory'
          ? 'inventory-dir-group-all'
          : 'playbook-dir-group-all'
        : kind.place === 'inventory'
          ? 'inventory-dir-group'
          : 'playbook-dir-group'
    definitions = definitionsOfMap(parsed, map, {
      path,
      source,
      scope: kind.group === 'all' ? { kind: 'all' } : { kind: 'group', name: kind.group },
    })
  } else if (kind.kind === 'host-vars' && map) {
    definitions = definitionsOfMap(parsed, map, {
      path,
      source: kind.place === 'inventory' ? 'inventory-dir-host' : 'playbook-dir-host',
      scope: { kind: 'host', name: kind.host },
    })
  } else if (kind.kind === 'role-vars-file' && map) {
    definitions = definitionsOfMap(parsed, map, {
      path,
      source: kind.level,
      scope: { kind: 'role', name: kind.role },
    })
  } else if (kind.kind === 'inventory-file') {
    definitions = inventoryDefinitions(parsed, path)
  } else if (kind.kind === 'yaml' && looksLikePlaybook(parsed)) {
    playbook = playbookResult(parsed, path)
    definitions = playbook.definitions
  }

  const usages = [...usagesInText(path, text, 'jinja'), ...(playbook?.usages ?? [])]
  return { text, parsed, definitions, usages, playbook, problem: undefined, encrypted: false }
}

const dirOf = (path: string): string =>
  path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : ''

/** `a/b/../c` → `a/c`; undefined when it leaves the project. */
function resolveRelative(base: string, file: string): string | undefined {
  const parts = (file.startsWith('/') ? file : `${base}/${file}`)
    .split('/')
    .filter((part) => part !== '' && part !== '.')
  const out: string[] = []
  for (const part of parts) {
    if (part === '..') {
      if (out.length === 0) return undefined
      out.pop()
    } else out.push(part)
  }
  return out.join('/')
}

/**
 * The variable model of a project, kept up to date file by file: `update` takes a changed file
 * (or `undefined` text for a deleted one) and only that file is read again.
 */
export class ProjectIndex {
  private readonly files = new Map<string, FileAnalysis>()

  constructor(private options: ModelOptions) {}

  setOptions(options: ModelOptions): void {
    if (JSON.stringify(options) === JSON.stringify(this.options)) return
    this.options = options
    // Where a file stands changed: every file is looked at again the next time it is given.
    const texts = [...this.files].map(([path, analysis]) => [path, analysis.text] as const)
    this.files.clear()
    for (const [path, text] of texts) this.update(path, text)
  }

  update(path: string, text: string | undefined): void {
    if (text === undefined) {
      this.files.delete(path)
      return
    }
    if (this.files.get(path)?.text === text) return
    this.files.set(path, analyzeFile(path, text, this.options))
  }

  /** The model as it is now. */
  get model(): ProjectModel {
    const definitions: VarDefinition[] = []
    const usages: VarUsage[] = []
    const problems: ProjectModel['problems'] = []
    const encryptedFiles: string[] = []

    for (const [path, analysis] of [...this.files].sort(([a], [b]) => a.localeCompare(b))) {
      definitions.push(...analysis.definitions)
      usages.push(...analysis.usages)
      if (analysis.problem) problems.push({ path, message: analysis.problem })
      if (analysis.encrypted) encryptedFiles.push(path)

      // Files a playbook names: their variables belong to the play (or to the task that includes them).
      for (const [list, source, certainty] of [
        [analysis.playbook?.varsFiles ?? [], 'play-vars-files', undefined],
        [analysis.playbook?.includeVars ?? [], 'include-vars', 'dynamic'],
      ] as const) {
        for (const reference of list) {
          const target = resolveRelative(dirOf(path), reference.file)
          const other = target === undefined ? undefined : this.files.get(target)
          const map = other?.parsed && asMap(other.parsed.doc.contents)
          if (target !== undefined && other?.parsed && map) {
            definitions.push(
              ...definitionsOfMap(other.parsed, map, {
                path: target,
                source,
                scope: { kind: 'play', playbook: path, play: reference.play },
                ...(certainty && {
                  certainty,
                  reason: 'loaded by include_vars when the task runs',
                }),
              }),
            )
          } else if (target !== undefined && other?.encrypted) {
            if (!encryptedFiles.includes(target)) encryptedFiles.push(target)
          }
        }
      }
    }
    return { definitions, usages, problems, encryptedFiles }
  }
}

/** The model of a set of files, in one go. */
export function buildProjectModel(
  files: Array<{ path: string; text: string }>,
  options: ModelOptions,
): ProjectModel {
  const index = new ProjectIndex(options)
  for (const file of files) index.update(file.path, file.text)
  return index.model
}
