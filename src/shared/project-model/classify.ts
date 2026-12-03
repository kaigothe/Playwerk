import type { ModelOptions } from './types'

/** What a file of the project is to the variable analysis, from its path (and, for inventories, the options). */
export type FileKind =
  | { kind: 'group-vars'; group: string; place: 'inventory' | 'playbook' }
  | { kind: 'host-vars'; host: string; place: 'inventory' | 'playbook' }
  | { kind: 'role-vars-file'; role: string; level: 'role-defaults' | 'role-vars' }
  | { kind: 'inventory-file' }
  | { kind: 'template' }
  | { kind: 'yaml' }
  | { kind: 'other' }

const YAML = /\.(ya?ml|json)$/i
const dirOf = (path: string): string =>
  path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : ''

/** The folders of the inventories: where `group_vars` next to them is the inventory's own. */
export function inventoryDirs(sources: string[]): string[] {
  return sources.map((source) => {
    const last = source.split('/').pop() ?? ''
    return last.includes('.') ? dirOf(source) : source
  })
}

function placeOf(varsFolderParent: string, options: ModelOptions): 'inventory' | 'playbook' {
  const dirs = inventoryDirs(options.inventorySources)
  return dirs.some(
    (dir) => dir !== '' && (varsFolderParent === dir || varsFolderParent.startsWith(`${dir}/`)),
  )
    ? 'inventory'
    : 'playbook'
}

export function classifyPath(path: string, options: ModelOptions): FileKind {
  if (/\.j2$/i.test(path) || /(^|\/)templates\//.test(path)) return { kind: 'template' }
  if (!YAML.test(path)) return { kind: 'other' }

  // group_vars/<group>.yml  or  group_vars/<group>/<file>.yml
  const group = /^(.*?)(?:^|\/)?group_vars\/([^/]+?)(?:\.(?:ya?ml|json)|\/.+)$/.exec(path)
  if (group) {
    const parent = path.slice(0, path.indexOf('group_vars')).replace(/\/$/, '')
    return { kind: 'group-vars', group: group[2]!, place: placeOf(parent, options) }
  }
  const host = /^(.*?)(?:^|\/)?host_vars\/([^/]+?)(?:\.(?:ya?ml|json)|\/.+)$/.exec(path)
  if (host) {
    const parent = path.slice(0, path.indexOf('host_vars')).replace(/\/$/, '')
    return { kind: 'host-vars', host: host[2]!, place: placeOf(parent, options) }
  }

  // roles/<role>/defaults/main.yml, roles/<role>/vars/main.yml, or main/<file>.yml below them.
  const role =
    /(?:^|\/)roles\/([^/]+)\/(defaults|vars)\/(?:main\.(?:ya?ml|json)|main\/.+\.(?:ya?ml|json))$/.exec(
      path,
    )
  if (role) {
    return {
      kind: 'role-vars-file',
      role: role[1]!,
      level: role[2] === 'defaults' ? 'role-defaults' : 'role-vars',
    }
  }

  if (options.inventorySources.includes(path)) return { kind: 'inventory-file' }
  return { kind: 'yaml' }
}
