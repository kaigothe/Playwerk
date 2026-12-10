import { parse } from 'yaml'
import { unwrap } from '@renderer/lib/ipc'

/** What the Baukasten knows about a role of the project: how much it holds and its variables. */
export interface RoleInfo {
  name: string
  tasks: number
  handlers: number
  /** The variables of `defaults/main.yml` with their values (as text). */
  defaults: Array<{ name: string; value: string }>
}

const cache = new Map<string, Promise<RoleInfo>>()

async function text(path: string): Promise<string | undefined> {
  try {
    const file = await unwrap(window.playwerk.workspace.readFile({ path }))
    return file.kind === 'text' ? file.content : undefined
  } catch {
    return undefined
  }
}

const count = (source: string | undefined): number => {
  if (source === undefined) return 0
  try {
    const parsed: unknown = parse(source)
    return Array.isArray(parsed) ? parsed.length : 0
  } catch {
    return 0
  }
}

/** Reads the three files of a role; a file that is missing, encrypted or no YAML counts as empty. */
export function loadRoleInfo(project: string, name: string): Promise<RoleInfo> {
  const key = `${project}\0${name}`
  let known = cache.get(key)
  if (!known) {
    known = (async () => {
      const [tasks, handlers, defaults] = await Promise.all([
        text(`roles/${name}/tasks/main.yml`),
        text(`roles/${name}/handlers/main.yml`),
        text(`roles/${name}/defaults/main.yml`),
      ])
      let vars: Array<{ name: string; value: string }> = []
      try {
        const parsed: unknown = defaults === undefined ? undefined : parse(defaults)
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          vars = Object.entries(parsed).map(([variable, value]) => ({
            name: variable,
            value: typeof value === 'string' ? value : JSON.stringify(value),
          }))
        }
      } catch {
        // not YAML: no defaults to show
      }
      return { name, tasks: count(tasks), handlers: count(handlers), defaults: vars }
    })()
    cache.set(key, known)
  }
  return known
}

/** Forgets what was read (a role file may have changed). */
export function forgetRoleInfo(): void {
  cache.clear()
}
