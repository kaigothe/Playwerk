/*
 * Finds secrets that stand in a project's files in the clear: private keys, tokens, passwords in
 * variables. Pure functions on text, with no Node or Electron in them: the app, the pre-commit
 * hook (M2-10) and the tests use the same ones.
 *
 * What is found is never passed on as it is: a finding carries a masked preview, so that the list
 * of findings (in a window, a log, a terminal) does not become a second place for the secret.
 */

export type SecretSeverity = 'error' | 'warning'

export interface SecretRule {
  id: string
  severity: SecretSeverity
  /** What is wrong, in a sentence. */
  title: string
  /** What to do about it. */
  advice: string
}

export interface SecretFinding {
  rule: RuleId
  severity: SecretSeverity
  /** Relative to the project, with `/`. */
  path: string
  /** 1-based. */
  line: number
  /** 1-based column where the secret starts. */
  column: number
  /** The rule's title. */
  message: string
  /** The start of the secret and stars: enough to recognise it, not to use it. */
  preview: string
  /** The name of the variable, for `ansible-secret-variable`: the quick action encrypts its value. */
  variable?: string
}

export const rules = {
  'private-key': {
    id: 'private-key',
    severity: 'error',
    title: 'A private key stands in the file.',
    advice:
      'Remove it from the repository, replace the key (it has to be taken as known by now), and keep it in a vault file or a secret store.',
  },
  'aws-access-key': {
    id: 'aws-access-key',
    severity: 'error',
    title: 'An AWS access key ID stands in the file.',
    advice: 'Deactivate the key in AWS, create a new one and keep it encrypted.',
  },
  'github-token': {
    id: 'github-token',
    severity: 'error',
    title: 'A GitHub token stands in the file.',
    advice: 'Revoke the token on GitHub, create a new one and keep it encrypted.',
  },
  'slack-token': {
    id: 'slack-token',
    severity: 'error',
    title: 'A Slack token stands in the file.',
    advice: 'Revoke the token in Slack, create a new one and keep it encrypted.',
  },
  jwt: {
    id: 'jwt',
    severity: 'warning',
    title: 'A JSON Web Token stands in the file.',
    advice:
      'A token that is still valid is as good as a password: remove it, and keep it encrypted if it is needed.',
  },
  'ansible-secret-variable': {
    id: 'ansible-secret-variable',
    severity: 'error',
    title: 'A variable that looks like a secret has its value in the clear.',
    advice:
      'Encrypt the value with Ansible Vault (`!vault`), or move the variable into a vault file.',
  },
  'high-entropy': {
    id: 'high-entropy',
    severity: 'warning',
    title: 'A value that looks random stands in the file, perhaps a secret.',
    advice:
      'If it is a secret, encrypt it with Ansible Vault; if it is not, add an exception with a reason.',
  },
} as const satisfies Record<string, SecretRule>

export type RuleId = keyof typeof rules
export const ruleIds = Object.keys(rules) as RuleId[]

/** A variable name that suggests a secret. `*_key` but not `*_keys` or `key` alone, which are too common. */
const SECRET_NAME =
  /(^|[_.-])(password|passwd|passphrase|secret|token|api[_-]?key|apikey|private[_-]?key|access[_-]?key|credentials?|auth)([_.-]|$)|_key$/i

/**
 * Folders that hold other people's code or tool output, never the project's own files: installed
 * collections (`.ansible`), dependencies, virtual environments, caches.
 */
export const SKIPPED_FOLDER_NAMES: ReadonlySet<string> = new Set([
  '.git',
  'node_modules',
  '.venv',
  'venv',
  '.tox',
  '__pycache__',
  '.mypy_cache',
  '.pytest_cache',
  '.cache',
  '.ansible',
  'ansible_collections',
  'site-packages',
  '.terraform',
  '.playwerk',
  '.idea',
  '.vscode',
])

/** Whether a path lies in a folder that is left out. */
export function isSkippedPath(path: string): boolean {
  return path.split('/').some((part) => SKIPPED_FOLDER_NAMES.has(part))
}

/**
 * Files in which `name: value` and `name=value` are variables of a configuration. In source code
 * (`password = str(…)`) and in JSON (hashes of lock files) the same shape means something else.
 */
function isConfigFile(path: string): boolean {
  const base = path.slice(path.lastIndexOf('/') + 1)
  const dot = base.lastIndexOf('.')
  if (dot <= 0) return true // `hosts`, `inventory`: files of the inventory have no extension
  return /^(ya?ml|ini|cfg|conf|env|properties|toml|j2|jinja2?|tpl)$/i.test(base.slice(dot + 1))
}

/** A value that is not a secret in the clear: a reference, an expression, an empty or placeholder text. */
function isReference(value: string): boolean {
  const v = value.trim()
  if (v === '' || v === '~' || /^(null|true|false|yes|no)$/i.test(v)) return true
  if (v.startsWith('{{') || v.includes('{{') || v.startsWith('$') || v.startsWith('!')) return true
  if (/^(\||>)[+-]?\d*$/.test(v)) return true // the start of a block scalar
  if (/^[<[].*[>\]]$/.test(v)) return true // <your password here>, [list]
  if (/^(change[-_ ]?me|todo|xxx+|\*+|<.*>|none|secret|password|example|your[-_ ].*)$/i.test(v))
    return true
  // A setting of a word, not a secret: `id-token: write`, `auth: basic`.
  if (
    /^(read|write|read-all|write-all|admin|basic|bearer|digest|always|never|default|auto)$/i.test(v)
  )
    return true
  return false
}

/** Shannon entropy in bits per character. */
export function entropy(text: string): number {
  if (text.length === 0) return 0
  const counts = new Map<string, number>()
  for (const char of text) counts.set(char, (counts.get(char) ?? 0) + 1)
  let bits = 0
  for (const count of counts.values()) {
    const p = count / text.length
    bits -= p * Math.log2(p)
  }
  return bits
}

function mask(secret: string): string {
  const shown = secret.slice(0, Math.min(4, Math.floor(secret.length / 4)))
  return `${shown}${'*'.repeat(8)}`
}

const unquote = (value: string): string => {
  const v = value.trim()
  const quoted = /^(["'])(.*)\1\s*(#.*)?$/.exec(v)
  if (quoted) return quoted[2]!
  // An unquoted value ends at a comment.
  return v.replace(/\s+#.*$/, '')
}

interface KnownPattern {
  rule: RuleId
  pattern: RegExp
}

const KNOWN: KnownPattern[] = [
  {
    rule: 'private-key',
    pattern: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP |ENCRYPTED )?PRIVATE KEY(?: BLOCK)?-----/g,
  },
  { rule: 'aws-access-key', pattern: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g },
  {
    rule: 'github-token',
    pattern: /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{50,})\b/g,
  },
  { rule: 'slack-token', pattern: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g },
  { rule: 'jwt', pattern: /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g },
]

/**
 * Lines that belong to an inline `!vault |` value (the encrypted text), and to a block scalar that
 * contains one: they are not looked at. A whole vault file is skipped by the caller.
 */
function vaultBlockLines(lines: string[]): Set<number> {
  const skipped = new Set<number>()
  for (let index = 0; index < lines.length; index++) {
    const match = /^(\s*(?:-\s+)?)(?:[^\s#][^:#]*:)?\s*!vault\s*\|[-+]?\s*$/.exec(lines[index]!)
    if (!match) continue
    const keyIndent = (match[1] ?? '').replace(/-\s+$/, '').length
    for (let next = index + 1; next < lines.length; next++) {
      const line = lines[next]!
      if (line.trim() === '') continue
      if (line.length - line.trimStart().length <= keyIndent) break
      skipped.add(next)
    }
  }
  return skipped
}

export const MAX_SCANNED_BYTES = 1024 * 1024

export interface ScanOptions {
  /** Rules switched off for the file (exceptions are applied by the caller; this is for tests). */
  skip?: ReadonlySet<string>
}

/** Findings in the text of one file. */
export function scanText(path: string, text: string, options: ScanOptions = {}): SecretFinding[] {
  // An encrypted file is where secrets are meant to be.
  if (text.trimStart().startsWith('$ANSIBLE_VAULT;')) return []
  if (text.length > MAX_SCANNED_BYTES) return []
  if (isSkippedPath(path)) return []

  const configFile = isConfigFile(path)
  const lines = text.split(/\r?\n/)
  const inVault = vaultBlockLines(lines)
  const findings: SecretFinding[] = []
  const seen = new Set<string>()
  const add = (finding: SecretFinding) => {
    if (options.skip?.has(finding.rule)) return
    const key = `${finding.line}:${finding.column}:${finding.rule}`
    if (seen.has(key)) return
    seen.add(key)
    findings.push(finding)
  }

  lines.forEach((line, index) => {
    if (inVault.has(index)) return
    const lineNumber = index + 1

    for (const { rule, pattern } of KNOWN) {
      for (const match of line.matchAll(pattern)) {
        add({
          rule,
          severity: rules[rule].severity,
          path,
          line: lineNumber,
          column: match.index + 1,
          message: rules[rule].title,
          preview: rule === 'private-key' ? '-----BEGIN ****' : mask(match[0]),
        })
      }
    }

    // `name: value` (YAML) or `name=value` (INI, `-e`): a secret-looking name with a literal value.
    if (!configFile) return
    const assignment = /^\s*(?:-\s+)?["']?([A-Za-z_][\w.-]*)["']?\s*[:=]\s*(.*)$/.exec(line)
    if (!assignment) return
    const [, name, rawValue] = assignment
    const value = unquote(rawValue!)
    if (value === '' || isReference(value)) return
    const column = line.indexOf(rawValue!, line.indexOf(name!) + name!.length) + 1

    if (SECRET_NAME.test(name!)) {
      // A path, a URL without credentials or a short word is not worth a finding.
      if (/^(\/|~\/|\.{1,2}\/|https?:\/\/[^@\s]*$)/.test(value)) return
      if (value.length < 4) return
      add({
        rule: 'ansible-secret-variable',
        severity: rules['ansible-secret-variable'].severity,
        path,
        line: lineNumber,
        column,
        message: rules['ansible-secret-variable'].title,
        preview: mask(value),
        variable: name!,
      })
      return
    }

    // Any other value that looks random and long: hashes of known formats and the like stay quiet.
    if (
      value.length >= 24 &&
      !/\s/.test(value) &&
      /^[A-Za-z0-9+/=_-]+$/.test(value) &&
      /[A-Za-z]/.test(value) &&
      /\d/.test(value) &&
      !/^[0-9a-f]+$/i.test(value) &&
      entropy(value) >= 4.3
    ) {
      add({
        rule: 'high-entropy',
        severity: rules['high-entropy'].severity,
        path,
        line: lineNumber,
        column,
        message: rules['high-entropy'].title,
        preview: mask(value),
        variable: name!,
      })
    }
  })

  return findings
}

/** A line of `.playwerk/secrets-ignore`: an exception with a reason. */
export interface SecretException {
  /** A path relative to the project; `*` stands for any characters except `/`, `**` for any. */
  path: string
  /** A rule id, or `*` for all rules. */
  rule: string
  reason: string
}

/**
 * The exceptions file: one per line, `path  rule  reason`, fields separated by spaces or tabs, the
 * reason being the rest of the line. Lines starting with `#` and empty lines are comments. An
 * exception without a reason is no exception: a decision that nobody can understand later.
 */
export function parseExceptions(text: string): {
  exceptions: SecretException[]
  problems: Array<{ line: number; message: string }>
} {
  const exceptions: SecretException[] = []
  const problems: Array<{ line: number; message: string }> = []
  text.split(/\r?\n/).forEach((raw, index) => {
    const line = raw.trim()
    if (line === '' || line.startsWith('#')) return
    const match = /^(\S+)\s+(\S+)\s+(.+)$/.exec(line)
    if (!match) {
      problems.push({ line: index + 1, message: 'Expected: path, rule and a reason.' })
      return
    }
    const [, path, rule, reason] = match
    if (rule !== '*' && !(rule! in rules)) {
      problems.push({ line: index + 1, message: `Unknown rule "${rule}".` })
      return
    }
    exceptions.push({ path: path!, rule: rule!, reason: reason!.trim() })
  })
  return { exceptions, problems }
}

function pathMatches(pattern: string, path: string): boolean {
  const escaped = pattern
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*/g, '\u0000')
    .replace(/\*/g, '[^/]*')
    .replaceAll('\u0000', '.*')
  return new RegExp(`^${escaped}$`).test(path)
}

/** Leaves out the findings that an exception covers. */
export function applyExceptions(
  findings: SecretFinding[],
  exceptions: SecretException[],
): SecretFinding[] {
  return findings.filter(
    (finding) =>
      !exceptions.some(
        (exception) =>
          (exception.rule === '*' || exception.rule === finding.rule) &&
          pathMatches(exception.path, finding.path),
      ),
  )
}

/** The line to add to the exceptions file. */
export function formatException(exception: SecretException): string {
  return `${exception.path}  ${exception.rule}  ${exception.reason.replace(/\s+/g, ' ').trim()}`
}
