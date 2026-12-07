import type { DocOption, DocReturn, ModuleDetail, PluginType } from '@shared/modules'
import { markupToMarkdown } from '../lsp/markup'

/** `ansible-doc` may print warnings before the JSON; the object starts at the first line that begins with a brace. */
function jsonOf(stdout: string): Record<string, unknown> | undefined {
  const start = stdout.search(/^\{/m)
  if (start === -1) return undefined
  try {
    const parsed: unknown = JSON.parse(stdout.slice(start))
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : undefined
  } catch {
    return undefined
  }
}

/** The names and short descriptions of `ansible-doc -t <type> --list --json`. */
export function parseList(stdout: string): Record<string, string> | undefined {
  const parsed = jsonOf(stdout)
  if (!parsed) return undefined
  const list: Record<string, string> = {}
  for (const [name, short] of Object.entries(parsed)) {
    list[name] = typeof short === 'string' ? short : ''
  }
  return list
}

/** The collection of a full name: `community.general.apk` → `community.general`; a short name has none. */
export function collectionOf(name: string): string {
  const parts = name.split('.')
  return parts.length >= 3 ? parts.slice(0, -1).join('.') : 'ansible.builtin'
}

const asText = (value: unknown): string | undefined => {
  if (value === undefined || value === null) return undefined
  if (typeof value === 'string') return value
  try {
    return JSON.stringify(value)
  } catch {
    return String(value)
  }
}

const lines = (value: unknown): string[] =>
  (Array.isArray(value) ? value : value === undefined || value === null ? [] : [value])
    .filter((line): line is string => typeof line === 'string')
    .map(markupToMarkdown)

const record = (value: unknown): Record<string, Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, Record<string, unknown>>)
    : {}

function parseOptions(value: unknown): DocOption[] {
  return Object.entries(record(value)).map(([name, raw]) => {
    const choices = raw['choices']
    return {
      name,
      required: raw['required'] === true,
      description: lines(raw['description']),
      aliases: Array.isArray(raw['aliases']) ? raw['aliases'].map(String) : [],
      choices: Array.isArray(choices)
        ? choices.map((choice) => asText(choice) ?? '')
        : typeof choices === 'object' && choices !== null
          ? Object.keys(choices)
          : [],
      suboptions: parseOptions(raw['suboptions']),
      ...(typeof raw['type'] === 'string' && { type: raw['type'] }),
      ...(typeof raw['elements'] === 'string' && { elements: raw['elements'] }),
      ...(raw['default'] !== undefined &&
        raw['default'] !== null && {
          default: asText(raw['default'])!,
        }),
      ...(raw['version_added'] !== undefined && { versionAdded: String(raw['version_added']) }),
    }
  })
}

function parseReturns(value: unknown): DocReturn[] {
  return Object.entries(record(value)).map(([name, raw]) => ({
    name,
    description: lines(raw['description']),
    contains: parseReturns(raw['contains']),
    ...(typeof raw['type'] === 'string' && { type: raw['type'] }),
    ...(raw['returned'] !== undefined && { returned: lines(raw['returned']).join(' ') }),
    ...(raw['sample'] !== undefined && { sample: asText(raw['sample'])! }),
  }))
}

function parseOne(
  name: string,
  type: PluginType,
  entry: Record<string, unknown>,
): ModuleDetail | undefined {
  const doc = entry['doc']
  if (typeof doc !== 'object' || doc === null) return undefined
  const d = doc as Record<string, unknown>
  const deprecated = d['deprecated'] as Record<string, unknown> | undefined
  return {
    name,
    type,
    collection: typeof d['collection'] === 'string' ? d['collection'] : collectionOf(name),
    shortDescription: markupToMarkdown(
      typeof d['short_description'] === 'string' ? d['short_description'] : '',
    ),
    description: lines(d['description']),
    options: parseOptions(d['options']),
    examples: typeof entry['examples'] === 'string' ? entry['examples'].trim() : '',
    returns: parseReturns(entry['return']),
    notes: lines(d['notes']),
    authors: Array.isArray(d['author'])
      ? d['author'].map(String)
      : typeof d['author'] === 'string'
        ? [d['author']]
        : [],
    ...(d['version_added'] !== undefined && { versionAdded: String(d['version_added']) }),
    ...(deprecated && {
      deprecated: typeof deprecated['why'] === 'string' ? markupToMarkdown(deprecated['why']) : '',
    }),
  }
}

/** The documentation of the plugins in the JSON of `ansible-doc -t <type> --json <names…>`, by name. */
export function parseDetails(stdout: string, type: PluginType): Map<string, ModuleDetail> {
  const found = new Map<string, ModuleDetail>()
  const parsed = jsonOf(stdout)
  if (!parsed) return found
  for (const [name, entry] of Object.entries(parsed)) {
    if (typeof entry !== 'object' || entry === null) continue
    const detail = parseOne(name, type, entry as Record<string, unknown>)
    if (detail) found.set(name, detail)
  }
  return found
}

const MAX_TEXT = 2500

/** What the search looks at besides the names: the description and the names of the parameters. */
export function searchText(detail: ModuleDetail): string {
  const names = detail.options.flatMap((option) => [option.name, ...option.aliases])
  return [...detail.description, names.join(' ')].join(' ').slice(0, MAX_TEXT)
}

/** A module name as `ansible-doc` takes it: letters, digits, dots and underscores. */
export const PLUGIN_NAME = /^[A-Za-z0-9_][A-Za-z0-9_.]*$/
