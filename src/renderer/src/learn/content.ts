import type { Language } from '@shared/project'

/*
 * The texts of the learning mode are Markdown files in the repository (`content/<language>/…`),
 * not strings in the code, so they can be read, corrected and translated like documentation.
 */

const files = import.meta.glob<string>('./content/*/*/*.md', {
  query: '?raw',
  import: 'default',
  eager: true,
})

export const TERM_IDS = [
  'play',
  'task',
  'handler',
  'role',
  'inventory',
  'precedence',
  'check',
  'idempotent',
] as const
export type TermId = (typeof TERM_IDS)[number]

export const TOUR_IDS = ['first-playbook', 'value-origin', 'safe-production'] as const
export type TourId = (typeof TOUR_IDS)[number]

function text(language: Language, kind: 'terms' | 'tours', id: string): string {
  return (
    files[`./content/${language}/${kind}/${id}.md`] ?? files[`./content/de/${kind}/${id}.md`] ?? ''
  )
}

export const termText = (language: Language, id: TermId): string => text(language, 'terms', id)

export interface TourStep {
  title: string
  markdown: string
}

/** The steps of a tour: each `## Heading` of its file with the text below it. */
export function tourSteps(language: Language, id: TourId): TourStep[] {
  return text(language, 'tours', id)
    .split(/^## /m)
    .map((part) => part.trim())
    .filter((part) => part !== '')
    .map((part) => {
      const newline = part.indexOf('\n')
      return { title: part.slice(0, newline).trim(), markdown: part.slice(newline + 1).trim() }
    })
}
