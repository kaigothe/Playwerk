import { execFile } from 'node:child_process'
import { readFile, realpath, stat } from 'node:fs/promises'
import { join, relative, resolve, sep } from 'node:path'
import { promisify } from 'node:util'
import {
  applyExceptions,
  MAX_SCANNED_BYTES,
  parseExceptions,
  rules,
  scanText,
  type SecretFinding,
} from '@shared/secrets/scan'

const run = promisify(execFile)

export const USAGE = `Usage: playwerk scan [--staged] [paths...]

Looks for secrets (private keys, tokens, passwords in variables) in files.

  --staged   scan what is staged for the next commit (git diff --cached), as it is staged
  paths      files or folders to scan; without paths and without --staged, the current folder

Exceptions are read from .playwerk/secrets-ignore. Exit code 1 when something was found.`

export interface CliResult {
  exitCode: number
  stdout: string
  stderr: string
}

async function git(cwd: string, args: string[], input?: Buffer): Promise<Buffer> {
  const { stdout } = await run('git', args, {
    cwd,
    encoding: 'buffer',
    maxBuffer: 64 * 1024 * 1024,
    ...(input && { input }),
  })
  return stdout
}

/** Text that is not a text file: a NUL byte in the first bytes. */
const looksBinary = (buffer: Buffer): boolean => buffer.subarray(0, 8000).includes(0)

function format(findings: SecretFinding[]): string {
  const lines: string[] = []
  for (const finding of findings) {
    const rule = rules[finding.rule]
    lines.push(
      `${finding.path}:${finding.line}:${finding.column}  ${finding.severity}  ${finding.rule}`,
    )
    lines.push(
      `    ${rule.title}${finding.variable ? ` (${finding.variable}: ${finding.preview})` : ` (${finding.preview})`}`,
    )
    lines.push(`    ${rule.advice}`)
  }
  return lines.join('\n')
}

const SKIPPED = /(^|\/)(\.git|node_modules|\.venv|__pycache__|\.playwerk)(\/|$)/

async function listFolder(root: string, folder: string, found: string[], depth = 0): Promise<void> {
  if (depth > 10 || found.length > 5000) return
  const { readdir } = await import('node:fs/promises')
  for (const entry of await readdir(join(root, folder), { withFileTypes: true }).catch(() => [])) {
    const rel = folder === '' ? entry.name : `${folder}/${entry.name}`
    if (SKIPPED.test(rel)) continue
    if (entry.isDirectory()) await listFolder(root, rel, found, depth + 1)
    else if (entry.isFile()) found.push(rel)
  }
}

/**
 * The command line of the secret scanner: `playwerk scan [--staged] [paths...]`. Used by the
 * pre-commit hook, and by hand. Pure of Electron; runs under Node.
 */
export async function runCli(argv: string[], cwd: string): Promise<CliResult> {
  const [command, ...rest] = argv
  if (command === undefined || command === '--help' || command === '-h' || command === 'help') {
    return { exitCode: command === undefined ? 2 : 0, stdout: `${USAGE}\n`, stderr: '' }
  }
  if (command !== 'scan')
    return { exitCode: 2, stdout: '', stderr: `Unknown command "${command}".\n\n${USAGE}\n` }

  const staged = rest.includes('--staged')
  const unknown = rest.find((arg) => arg.startsWith('-') && arg !== '--staged')
  if (unknown)
    return { exitCode: 2, stdout: '', stderr: `Unknown option "${unknown}".\n\n${USAGE}\n` }
  const paths = rest.filter((arg) => !arg.startsWith('-'))

  // The folder the paths and the exceptions are relative to: the repository, when there is one.
  let root = cwd
  try {
    root = (await git(cwd, ['rev-parse', '--show-toplevel'])).toString().trim() || cwd
  } catch {
    if (staged)
      return { exitCode: 2, stdout: '', stderr: 'Not in a Git repository: --staged needs one.\n' }
  }

  const { exceptions, problems } = parseExceptions(
    await readFile(join(root, '.playwerk/secrets-ignore'), 'utf8').catch(() => ''),
  )
  const all: SecretFinding[] = []

  if (staged) {
    // Added, copied, modified or renamed files: what is staged, not what the working folder holds now.
    const names = (await git(root, ['diff', '--cached', '--name-only', '--diff-filter=ACMR', '-z']))
      .toString()
      .split('\0')
      .filter((name) => name !== '' && !SKIPPED.test(name))
    for (const name of names) {
      const content = await git(root, ['show', `:${name}`]).catch(() => undefined)
      if (!content || content.length > MAX_SCANNED_BYTES || looksBinary(content)) continue
      all.push(...scanText(name, content.toString('utf8')))
    }
  } else {
    const files: string[] = []
    // Git reports the real path of the repository (macOS: /private/var, not /var): so does this.
    const here = await realpath(cwd).catch(() => cwd)
    for (const target of paths.length > 0 ? paths : ['.']) {
      const absolute = resolve(here, target)
      const rel = relative(root, absolute).split(sep).join('/')
      if (rel.startsWith('..'))
        return { exitCode: 2, stdout: '', stderr: `"${target}" is outside the repository.\n` }
      const info = await stat(absolute).catch(() => undefined)
      if (!info) return { exitCode: 2, stdout: '', stderr: `"${target}" does not exist.\n` }
      if (info.isDirectory()) await listFolder(root, rel === '' ? '' : rel, files)
      else files.push(rel)
    }
    for (const rel of files) {
      const buffer = await readFile(join(root, rel)).catch(() => undefined)
      if (!buffer || buffer.length > MAX_SCANNED_BYTES || looksBinary(buffer)) continue
      all.push(...scanText(rel, buffer.toString('utf8')))
    }
  }

  const findings = applyExceptions(all, exceptions)
  const notes = problems.map(
    (problem) => `.playwerk/secrets-ignore, line ${problem.line}: ${problem.message}`,
  )

  if (findings.length === 0) {
    return { exitCode: 0, stdout: '', stderr: notes.length > 0 ? `${notes.join('\n')}\n` : '' }
  }
  const footer = [
    '',
    `${findings.length} possible secret${findings.length === 1 ? '' : 's'} found. Nothing is shown in full on purpose.`,
    'Encrypt the value with Ansible Vault, or, if it is no secret, add a line with a reason to',
    '.playwerk/secrets-ignore:  <path>  <rule>  <reason>',
    ...(staged ? ['To commit anyway (not recommended): git commit --no-verify'] : []),
  ]
  return {
    exitCode: 1,
    stdout: '',
    stderr: `${format(findings)}\n${footer.join('\n')}\n${notes.length > 0 ? `${notes.join('\n')}\n` : ''}`,
  }
}
