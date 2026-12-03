import type { RunOptions } from '@shared/run'
import { GROUP_NAME, HOST_NAME, VAR_NAME } from '../inventory/edit'

export class RunInputError extends Error {}

/** No leading dash: a tag is never taken for an option. */
export const TAG_NAME = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}$/

/** Names (hosts, groups, `all`) separated by commas: no patterns, no options. */
export function isValidLimit(limit: string): boolean {
  const names = limit.split(',')
  return (
    names.length <= 100 &&
    names.every((name) => name === 'all' || HOST_NAME.test(name) || GROUP_NAME.test(name))
  )
}

/**
 * The arguments of `ansible-playbook` for the options of the window. Everything that comes from
 * the window is checked here and then passed as separate arguments, never through a shell.
 */
export function buildRunArgs(
  options: RunOptions,
  playbook: string,
  source: string | undefined,
): string[] {
  if (options.limit !== undefined && options.limit !== '' && !isValidLimit(options.limit)) {
    throw new RunInputError('The limit must be host or group names separated by commas.')
  }
  for (const tag of [...options.tags, ...options.skipTags]) {
    if (!TAG_NAME.test(tag)) throw new RunInputError(`"${tag}" is not a tag name.`)
  }
  for (const key of Object.keys(options.extraVars)) {
    if (!VAR_NAME.test(key)) throw new RunInputError(`"${key}" is not a variable name.`)
  }
  if (!Number.isInteger(options.verbosity) || options.verbosity < 0 || options.verbosity > 4) {
    throw new RunInputError('Verbosity is 0 to 4.')
  }

  const args: string[] = []
  if (source) args.push('-i', source)
  if (options.limit) args.push('--limit', options.limit)
  if (options.tags.length > 0) args.push('--tags', options.tags.join(','))
  if (options.skipTags.length > 0) args.push('--skip-tags', options.skipTags.join(','))
  if (options.mode === 'check') args.push('--check')
  if (options.mode === 'check' || options.diff) args.push('--diff')
  if (options.become) args.push('--become')
  if (options.verbosity > 0) args.push(`-${'v'.repeat(options.verbosity)}`)
  if (Object.keys(options.extraVars).length > 0) args.push('-e', JSON.stringify(options.extraVars))
  args.push('--', playbook)
  return args
}

/**
 * The hosts of `ansible-playbook --list-hosts`: under each `play #1 (pattern): name` a line
 * `hosts (3):` and the names, one per line. A host that is in several plays is listed once.
 */
export function parseListHosts(output: string): string[] {
  const hosts = new Set<string>()
  let inList = false
  for (const raw of output.split('\n')) {
    if (/^\s*hosts \(\d+\):\s*$/.test(raw)) {
      inList = true
      continue
    }
    if (!inList) continue
    const name = raw.trim()
    // The list ends at the next play, the next heading or an empty line.
    if (name === '' || /^(play #|pattern:|hosts \()/.test(name) || /^\w[\w ]*:/.test(name)) {
      inList = name !== '' && /^hosts \(/.test(name)
      continue
    }
    if (HOST_NAME.test(name)) hosts.add(name)
  }
  return [...hosts]
}

/** `TASK TAGS: [a, b]` of `ansible-playbook --list-tags`, without `always` and `never` (they are not for choosing). */
export function parseTags(output: string): string[] {
  const tags = new Set<string>()
  for (const match of output.matchAll(/TASK TAGS:\s*\[([^\]]*)\]/g)) {
    for (const tag of match[1]!.split(',')) {
      const name = tag.trim()
      if (TAG_NAME.test(name) && name !== 'always' && name !== 'never') tags.add(name)
    }
  }
  return [...tags].sort()
}
