import { relative, sep } from 'node:path'
import { watch } from 'chokidar'
import { HIDDEN_DIRECTORIES } from '@shared/workspace'
import { log } from '../log'

/** What inside `.git` tells that Git's view changed; the rest (objects, packs) is noise. */
const WATCHED_GIT_ENTRIES = new Set(['HEAD', 'index', 'refs'])

/**
 * Whether a path is left out of watching: generated folders, and the inside of `.git` except for
 * the few files whose change means a commit, a checkout or staging.
 */
export function isIgnoredPath(root: string, path: string): boolean {
  const rel = relative(root, path)
  if (rel === '' || rel.startsWith('..')) return false
  const parts = rel.split(sep)
  if (
    parts.some(
      (part) => part !== '.git' && (HIDDEN_DIRECTORIES as readonly string[]).includes(part),
    )
  ) {
    return true
  }
  if (parts[0] === '.git') {
    if (parts.length === 1) return false
    return !WATCHED_GIT_ENTRIES.has(parts[1]!) || parts.at(-1)!.endsWith('.lock')
  }
  return false
}

export interface ProjectWatcher {
  close: () => Promise<void>
}

/**
 * Calls `onChange` when something in the project folder changes, and when Git's state does.
 * Bursts (a checkout touches hundreds of files) are merged: it fires once, `debounceMs` after
 * the last change.
 */
export function watchProject(
  root: string,
  onChange: () => void,
  options: { debounceMs?: number } = {},
): ProjectWatcher {
  const debounceMs = options.debounceMs ?? 250
  let timer: NodeJS.Timeout | undefined
  let closed = false

  const watcher = watch(root, {
    ignoreInitial: true,
    ignored: (path) => isIgnoredPath(root, path),
    // Ansible projects are small next to a node_modules tree, but a clone of a big repo is not.
    depth: 20,
  })

  const schedule = () => {
    // An event can still arrive while the watcher is shutting down.
    if (closed) return
    clearTimeout(timer)
    timer = setTimeout(onChange, debounceMs)
  }
  watcher.on('all', schedule)
  watcher.on('error', (error) => log.warn('File watcher error', error))

  return {
    close: async () => {
      closed = true
      clearTimeout(timer)
      await watcher.close()
      clearTimeout(timer)
    },
  }
}
