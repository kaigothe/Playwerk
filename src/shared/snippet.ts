import { parse, parseDocument, stringify } from 'yaml'

/*
 * Own snippets: task sequences that are saved once and put into files again, with placeholders.
 * A snippet is a YAML file with a name, a description and a body; the body is a list of tasks
 * written with Monaco's placeholder syntax (`${1:default}`, `$2`), so that the editor can use it
 * as it is. Team snippets live in the project (`.playwerk/snippets/`), personal ones in the app data.
 */

export type SnippetScope = 'team' | 'personal'

export interface Snippet {
  /** `team:<file>` or `personal:<file>`. */
  id: string
  scope: SnippetScope
  /** File name in its folder. */
  file: string
  name: string
  description: string
  /** A YAML list of tasks at column 0, with placeholders. */
  body: string
}

export interface SnippetProblem {
  scope: SnippetScope
  file: string
  message: string
}

export interface SnippetList {
  snippets: Snippet[]
  problems: SnippetProblem[]
}

export const MAX_SNIPPET_BYTES = 64 * 1024
export const MAX_SNIPPET_FILES = 200
export const MAX_SNIPPET_NAME = 80
export const SNIPPET_FOLDER = '.playwerk/snippets'

export interface Placeholder {
  index: number
  /** What the placeholder says when nothing is entered; empty when it has none. */
  default: string
}

/** `${1:default}`, `${1}` or `$1` (a number, not a name: `$HOME` and `${HOME}` are not placeholders). */
const PLACEHOLDER = /(?<!\\)\$(?:\{(\d+)(?::([^{}]*))?\}|(\d+))/g

/** The placeholders of a body, once each, in the order of their numbers. `$0` (the end) is none. */
export function placeholdersOf(body: string): Placeholder[] {
  const found = new Map<number, string>()
  for (const match of body.matchAll(PLACEHOLDER)) {
    const index = Number(match[1] ?? match[3])
    if (index === 0) continue
    // The first one that has a default gives it.
    if (!found.has(index) || (found.get(index) === '' && match[2])) found.set(index, match[2] ?? '')
  }
  return [...found].sort((a, b) => a[0] - b[0]).map(([index, value]) => ({ index, default: value }))
}

/** The body with the placeholders replaced: by the value given, else by their default. `\$` becomes `$`. */
export function fillSnippet(body: string, values: Record<number, string> = {}): string {
  const defaults = new Map(placeholdersOf(body).map((p) => [p.index, p.default]))
  return body
    .replace(
      PLACEHOLDER,
      (_all, braced: string | undefined, _default, bare: string | undefined) => {
        const index = Number(braced ?? bare)
        if (index === 0) return ''
        return values[index] ?? defaults.get(index) ?? ''
      },
    )
    .replace(/\\\$/g, '$')
}

/** What is wrong with a body, if anything: it must be a YAML list (of tasks) once it is filled in. */
export function checkBody(body: string): 'empty' | 'yaml' | 'not-a-list' | undefined {
  if (body.trim() === '') return 'empty'
  const filled = fillSnippet(body)
  const document = parseDocument(filled)
  if (document.errors.length > 0) return 'yaml'
  const value: unknown = document.toJS()
  return Array.isArray(value) && value.length > 0 ? undefined : 'not-a-list'
}

/** Lines of a file moved to column 0 (what they have in common is taken away), as the body of a snippet. */
export function dedentLines(lines: readonly string[]): string {
  const indents = lines
    .filter((line) => line.trim() !== '')
    .map((line) => /^ */.exec(line)![0].length)
  const by = indents.length === 0 ? 0 : Math.min(...indents)
  return lines
    .map((line) => (line.trim() === '' ? '' : line.slice(by)))
    .join('\n')
    .replace(/\s+$/, '')
}

export function slugOf(name: string): string {
  const slug = name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
  return slug === '' ? 'snippet' : slug
}

export function serializeSnippet(snippet: Pick<Snippet, 'name' | 'description' | 'body'>): string {
  return stringify(
    {
      name: snippet.name,
      ...(snippet.description !== '' && { description: snippet.description }),
      body: snippet.body.replace(/\r/g, '').trimEnd() + '\n',
    },
    { lineWidth: 0, blockQuote: 'literal' },
  )
}

export type SnippetParse =
  { ok: true; name: string; description: string; body: string } | { ok: false; message: string }

export function parseSnippetFile(text: string): SnippetParse {
  let value: unknown
  try {
    value = parse(text)
  } catch (error) {
    return { ok: false, message: (error as Error).message.split('\n')[0] ?? 'invalid YAML' }
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    return { ok: false, message: 'the file must be a mapping with name and body' }
  const { name, description, body } = value as Record<string, unknown>
  if (typeof name !== 'string' || name.trim() === '' || name.length > MAX_SNIPPET_NAME)
    return { ok: false, message: 'name is missing or too long' }
  if (typeof body !== 'string') return { ok: false, message: 'body is missing' }
  if (description !== undefined && typeof description !== 'string')
    return { ok: false, message: 'description must be text' }
  const problem = checkBody(body)
  if (problem) return { ok: false, message: `body: ${problem}` }
  return {
    ok: true,
    name: name.trim(),
    description: (description as string | undefined) ?? '',
    body,
  }
}
