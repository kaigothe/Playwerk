import type { PrecedenceId } from './precedence-table'

/*
 * What the static analysis knows about the variables of a project: where each is defined, with
 * file and line, and where it is used. Nothing here is evaluated: values are shown as the text
 * that stands in the file, and what only Ansible can know is marked as unsafe.
 */

/** Where a definition applies. */
export type VarScope =
  | { kind: 'all' }
  | { kind: 'group'; name: string }
  | { kind: 'host'; name: string }
  | { kind: 'role'; name: string }
  | { kind: 'play'; playbook: string; play: string }
  | { kind: 'block'; playbook: string; line: number }
  | { kind: 'task'; playbook: string; line: number }

/**
 * How far a definition can be trusted to be what Ansible sees:
 *  - `static`: written in a file, applies as it stands.
 *  - `encrypted`: the value is in a vault; the name is known, the value is not.
 *  - `dynamic`: it depends on something only a run knows (`set_fact`, `register`, `include_vars`
 *    of a computed path, a name made with Jinja): shown, but never taken for sure.
 */
export type Certainty = 'static' | 'encrypted' | 'dynamic'

export interface VarDefinition {
  name: string
  /** The value as written, cut to a short excerpt. Empty for an encrypted value. */
  value: string
  /** The value holds Jinja (`{{ … }}`): it is an expression, not a value. */
  isExpression: boolean
  /** Relative to the project, with `/`. */
  path: string
  /** 1-based line of the name. */
  line: number
  source: PrecedenceId
  scope: VarScope
  certainty: Certainty
  /** Why it is not certain, in a few words (for `dynamic`). */
  reason?: string
}

/** Where in a file a variable is used. */
export type UsageContext = 'jinja' | 'when' | 'loop' | 'template' | 'other'

export interface VarUsage {
  name: string
  path: string
  /** 1-based. */
  line: number
  context: UsageContext
}

export interface ProjectModel {
  definitions: VarDefinition[]
  usages: VarUsage[]
  /** Files that could not be read as YAML (path and the first line of the error). */
  problems: Array<{ path: string; message: string }>
  /** Files that are encrypted as a whole: they define variables, but their names are not known. */
  encryptedFiles: string[]
}

/** What is known about the project's layout, from outside the files. */
export interface ModelOptions {
  /** Inventory sources (files or folders), relative to the project: where `group_vars` and `host_vars` of the inventory live. */
  inventorySources: string[]
}
