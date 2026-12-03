import { dirname, posix } from 'node:path'
import type { DefinitionLocation, TextRange } from '@shared/lsp'
import { findRoleRefs, findTaskModules } from './tasks'

/*
 * "Go to definition" for what the language server does not know: roles and the files that a
 * playbook includes. The server answers for modules (and their source lies outside the project),
 * so a role name or an included file has no answer from it.
 */

const contains = (range: TextRange, line: number, column: number) =>
  line === range.line && column >= range.column && column <= range.endColumn

/** `ansible.builtin.include_role`, `include_role` and `ansible.legacy.include_role` are the same. */
const lastPart = (module: string) => module.split('.').at(-1) ?? module

const FILE_MODULES = new Set([
  'include_tasks',
  'import_tasks',
  'import_playbook',
  'include',
  'include_vars',
])
const ROLE_MODULES = new Set(['include_role', 'import_role'])

/** The file where a role's tasks are, among the places a project keeps roles. */
function roleCandidates(fileDir: string, role: string): string[] {
  const here = posix.join(fileDir, 'roles', role)
  const top = posix.join('roles', role)
  // A role may be in the roles folder next to the playbook, or in the project's own.
  return [...new Set([here, top])].flatMap((base) => [
    posix.join(base, 'tasks/main.yml'),
    posix.join(base, 'tasks/main.yaml'),
  ])
}

/** A file named in a playbook is relative to the file that names it. */
function fileCandidates(fileDir: string, file: string): string[] {
  if (file.includes('{{') || file.startsWith('/') || file.includes('..')) return []
  const relative = posix.normalize(posix.join(fileDir, file))
  // Inside a role the tasks folder is the starting point, whatever the including file's own place.
  return [relative]
}

/**
 * Where the name under the cursor leads, for a role or an included file. `exists` tells whether
 * a project path is a file. Returns places inside the project only.
 */
export async function definitionFromProject(
  path: string,
  text: string,
  line: number,
  column: number,
  exists: (path: string) => Promise<boolean>,
): Promise<DefinitionLocation[]> {
  const fileDir =
    dirname(path).split('\\').join('/') === '.' ? '' : dirname(path).split('\\').join('/')
  const first = async (candidates: string[]): Promise<DefinitionLocation[]> => {
    for (const candidate of candidates) {
      if (await exists(candidate)) return [{ path: candidate, line: 1, column: 1 }]
    }
    return []
  }

  // roles: [ common ]
  for (const role of findRoleRefs(text)) {
    if (contains(role.range, line, column)) return first(roleCandidates(fileDir, role.name))
  }

  for (const task of findTaskModules(text)) {
    const module = lastPart(task.module)

    if (ROLE_MODULES.has(module)) {
      const name = task.params.find((param) => param.name === 'name')?.value
      if (name && contains(name.range, line, column))
        return first(roleCandidates(fileDir, name.text))
    }

    if (FILE_MODULES.has(module)) {
      const target =
        task.argument ??
        task.params.find((param) => param.name === 'file' || param.name === '_raw_params')?.value
      if (target && contains(target.range, line, column))
        return first(fileCandidates(fileDir, target.text))
    }
  }
  return []
}
