import type { SecretFinding } from './secrets/scan'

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

/** A secret found in a file, and what is known about the exceptions of the project. */
export type SecretsResult =
  | {
      status: 'ok'
      findings: SecretFinding[]
      /** Findings left out because an exception covers them. */
      excepted: number
      /** Lines of `.playwerk/secrets-ignore` that could not be read (line and what is wrong). */
      problems: Array<{ line: number; message: string }>
      /** The scan stopped at its limit of files. */
      incomplete: boolean
    }
  | { status: 'failed'; message: string }

export type EncryptSecretResult =
  | { status: 'ok'; variable: string; vaultId: string }
  /** No vault is unlocked: unlock `id` first. */
  | { status: 'locked'; id: string }
  /** The text at that place is not what was found any more (the file changed): scan again. */
  | { status: 'changed' }
  | { status: 'conflict' }
  | { status: 'failed'; message: string }

/** The Git hook that scans staged files for secrets before a commit. */
export type HookStatus =
  | { status: 'not-git' }
  /** This system has no shell hooks (Windows). */
  | { status: 'unsupported' }
  | { status: 'none' }
  | { status: 'installed' }
  /**
   * Another hook is there and stays: Playwerk does not overwrite it. `snippet` is what to add to
   * it (or to the hook framework's own configuration) by hand.
   */
  | { status: 'other'; framework: 'pre-commit' | 'husky' | 'unknown'; snippet: string }

export type HookActionResult = { status: 'ok' } | { status: 'failed'; message: string } | HookStatus
