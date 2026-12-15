/*
 * Project-wide renaming (M9): what a rename would change, found without changing anything, so
 * that it can be shown, edited (single places left out) and then applied or undone.
 */

/** What is renamed. Roles, groups, hosts and file names follow (docs/plan/M9). */
export const RENAME_KINDS = ['variable', 'handler', 'tag'] as const
export type RenameKind = (typeof RENAME_KINDS)[number]

/** What a place is, for the preview. */
export type HitRole =
  'definition' | 'use' | 'register' | 'loop-var' | 'handler' | 'notify' | 'listen' | 'tag'

export interface RenameHit {
  /** `path:offset`, the same on every run over the same text. */
  id: string
  path: string
  /** 1-based. */
  line: number
  column: number
  /** 0-based offset in the file, and the length of the name there. */
  start: number
  length: number
  role: HitRole
  /** The line as it stands, for the preview. */
  context: string
}

/** Something to know before applying; the text is made from the code in the window. */
export interface RenameNotice {
  code:
    | 'dynamic' // a name in a string (`vars['x']`, `lookup('vars', 'x')`): cannot be followed
    | 'unreadable' // a file that is no valid YAML: not looked at
    | 'encrypted' // a vault file: its content is not known
    | 'local' // the name is made up by a `{% for %}` or `{% set %}` in this file
    | 'templated' // a name made with Jinja (`notify: "{{ x }}"`)
    | 'builtin' // a name Ansible itself uses
    | 'special-tag'
  path?: string
  line?: number
  detail?: string
}

export interface RenameConflict {
  code: 'exists' | 'used'
  /** How many places already use the new name, and in how many files. */
  count: number
  files: number
}

export type RenameError = 'empty' | 'same' | 'invalid' | 'reserved'

export interface RenamePlan {
  kind: RenameKind
  from: string
  to: string
  hits: RenameHit[]
  conflicts: RenameConflict[]
  notices: RenameNotice[]
  error?: RenameError
}

export interface SourceFile {
  path: string
  text: string
}

/** A plan as the window gets it: with the id to apply it by. */
export interface RenameReply extends RenamePlan {
  id: string
  /** The project has more files than are looked at. */
  incomplete: boolean
}

/** What applying changed, and the id to take it back by. */
export interface RenameDone {
  id: string
  files: number
  places: number
}
