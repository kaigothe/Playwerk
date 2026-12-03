import { homedir } from 'node:os'
import { delimiter, join } from 'node:path'
import { runProcess } from './run-process'

const START = '__PLAYWERK_ENV_START__'
const END = '__PLAYWERK_ENV_END__'

/**
 * Parses the output of `env`. Lines that do not start with `NAME=` continue the previous value
 * (multi-line values such as shell functions). Text outside the markers (motd, shell greetings)
 * is ignored.
 */
export function parseEnvOutput(output: string): Record<string, string> {
  const start = output.indexOf(START)
  const end = output.lastIndexOf(END)
  if (start === -1 || end === -1 || end < start) return {}

  const result: Record<string, string> = {}
  let current: string | undefined
  // The markers sit on their own lines; the newlines around the section are not part of it.
  const section = output
    .slice(start + START.length, end)
    .replace(/^\r?\n/, '')
    .replace(/\r?\n$/, '')
  for (const line of section.split('\n')) {
    const match = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(line)
    if (match) {
      current = match[1]!
      result[current] = match[2]!
    } else if (current !== undefined) {
      result[current] += `\n${line}`
    }
  }
  return result
}

/** Joins PATH lists, first list first, without duplicates and empty entries. */
export function mergePaths(...lists: (string | undefined)[]): string {
  const seen = new Set<string>()
  for (const list of lists) {
    for (const entry of list?.split(delimiter) ?? []) {
      if (entry !== '') seen.add(entry)
    }
  }
  return [...seen].join(delimiter)
}

/** Where Homebrew, pipx and user installs put tools; added when the login shell cannot be read. */
export function fallbackToolDirs(home = homedir()): string[] {
  return ['/opt/homebrew/bin', '/opt/homebrew/sbin', '/usr/local/bin', join(home, '.local/bin')]
}

export interface LoginEnvOptions {
  shell?: string
  timeoutMs?: number
}

/**
 * Reads the environment of the user's login shell. A GUI app started from the Finder gets a
 * minimal PATH without `/opt/homebrew/bin`, pipx or venv directories; the login shell has them.
 * Returns undefined when the shell does not answer in time or fails.
 */
export async function readLoginShellEnv(
  options: LoginEnvOptions = {},
): Promise<Record<string, string> | undefined> {
  const shell = options.shell ?? process.env['SHELL'] ?? '/bin/zsh'
  try {
    const result = await runProcess(
      shell,
      ['-ilc', `echo ${START}; env; echo ${END}`],
      // stdin closed at once: an interactive shell must not wait for input.
      { timeoutMs: options.timeoutMs ?? 5000, killGraceMs: 500, maxCapturedBytes: 4 * 1024 * 1024 },
    )
    if (result.timedOut || result.exitCode !== 0) return undefined
    const env = parseEnvOutput(result.stdout)
    return env['PATH'] ? env : undefined
  } catch {
    return undefined
  }
}

/**
 * The environment for tools started by the bridge: this process's environment plus what the
 * login shell adds. PATH entries of the login shell come first, because they carry the user's
 * own installs.
 */
export async function buildToolEnv(
  base: NodeJS.ProcessEnv = process.env,
  options: LoginEnvOptions = {},
): Promise<Record<string, string>> {
  const loginEnv = await readLoginShellEnv(options)
  const env: Record<string, string> = {}
  for (const [key, value] of Object.entries(base)) if (value !== undefined) env[key] = value
  Object.assign(env, loginEnv)
  env['PATH'] = loginEnv
    ? mergePaths(loginEnv['PATH'], base['PATH'])
    : mergePaths(base['PATH'], fallbackToolDirs().join(delimiter))
  return env
}
