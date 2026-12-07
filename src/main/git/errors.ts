import type { GitErrorCode, GitProgress } from '@shared/git-write'

/** A URL without user name and token (`https://user:token@host/x` → `https://host/x`). */
export function stripCredentials(url: string): string {
  return url.replace(/^([a-z][a-z0-9+.-]*:\/\/)[^/@\s]*@/i, '$1')
}

/** Removes `user:token@` from every URL in a text (logs, error messages). */
export function redactCredentials(text: string): string {
  return text.replace(/([a-z][a-z0-9+.-]*:\/\/)[^/@\s'"]+@/gi, '$1')
}

const RULES: Array<[GitErrorCode, RegExp]> = [
  [
    'no-identity',
    /Please tell me who you are|Author identity unknown|unable to auto-detect email address|empty ident name/i,
  ],
  ['locked', /index\.lock|Unable to create '.*\.lock'|another git process seems to be running/i],
  [
    'no-auth',
    /Permission denied \(publickey|Authentication failed|could not read Username|could not read Password|terminal prompts disabled|Host key verification failed|The requested URL returned error: 40[13]/i,
  ],
  [
    'unreachable',
    /Could not resolve host|Connection (refused|timed out|reset)|Network is unreachable|unable to access|does not appear to be a git repository|Could not read from remote repository|No route to host/i,
  ],
  [
    'rejected',
    /\[rejected\]|non-fast-forward|failed to push some refs|Updates were rejected|fetch first/i,
  ],
  ['hook', /hook (declined|failed|exited|returned)|pre-commit|commit-msg|pre-push|pre-receive/i],
]

/** The reason for a failed Git command, from its error output (run with `LC_ALL=C`). */
export function classifyGitError(stderr: string): GitErrorCode {
  for (const [code, pattern] of RULES) if (pattern.test(stderr)) return code
  return 'unknown'
}

/** One line of `--progress` output (`Receiving objects:  45% (9/20)`), or undefined. */
export function parseProgress(line: string): GitProgress | undefined {
  const match = /^(?:remote: )?([A-Za-z][A-Za-z ]*?):\s+(\d+)%/.exec(line.trim())
  if (match) return { phase: match[1]!, percent: Number(match[2]) }
  const phase = /^(?:remote: )?([A-Za-z][A-Za-z ]*?):/.exec(line.trim())
  return phase ? { phase: phase[1]! } : undefined
}
