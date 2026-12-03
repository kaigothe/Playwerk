/*
 * Findings of `ansible-lint` and of `ansible-playbook --syntax-check`, as the window sees them:
 * project-relative paths and 1-based positions.
 */

export type FindingSeverity = 'error' | 'warning' | 'info'

export interface Finding {
  /** `lint` or `syntax`. */
  source: 'lint' | 'syntax'
  /** The ansible-lint rule (`fqcn[action-core]`); not set for syntax errors. */
  rule?: string
  severity: FindingSeverity
  message: string
  /** Relative to the project. */
  path: string
  line: number
  column?: number
  /** Where the rule is explained. Always an ansible.com address. */
  docUrl?: string
}

export type CheckResult =
  | { status: 'ok'; findings: Finding[] }
  /** ansible-lint (or ansible-playbook) is not installed. */
  | { status: 'missing-tool'; tool: 'ansible-lint' | 'ansible-playbook' }
  | { status: 'failed'; message: string }
  /** Something is encrypted and no vault is unlocked (syntax check reads the playbook's vars). */
  | { status: 'vault-locked' }
