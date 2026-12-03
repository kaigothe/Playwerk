import { mkdir, rm, stat, writeFile } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import type { Controller } from '../bridge/controller'

/** Why a new project could not be created; the IPC layer turns it into an error code. */
export class CreateProjectError extends Error {
  constructor(
    readonly reason:
      | 'invalid-name'
      | 'invalid-role'
      | 'bad-parent'
      | 'exists'
      | 'galaxy-missing'
      | 'galaxy-failed',
    detail = '',
  ) {
    super(detail ? `${reason}: ${detail}` : reason)
    this.name = 'CreateProjectError'
  }
}

export interface CreateProjectDeps {
  controller: () => Promise<Controller>
  locateTool: (tool: string) => Promise<string | undefined>
  toolEnv: () => Promise<Record<string, string>>
}

export interface CreateProjectInput {
  /** Absolute path of the folder the project folder is created in. */
  parent: string
  /** Name of the new project folder. */
  name: string
  /** Name of the first role, created with `ansible-galaxy role init`. */
  role: string
}

/** A folder name that is one path segment and not hidden. */
export const PROJECT_NAME = /^[A-Za-z0-9][A-Za-z0-9._ -]{0,99}$/
/** What `ansible-galaxy role init` accepts without complaint: a Python-like identifier. */
export const ROLE_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,99}$/

export const ANSIBLE_CFG = `[defaults]
roles_path = roles
`

/**
 * Creates `<parent>/<name>/` with an `ansible.cfg` and a first role from
 * `ansible-galaxy role init` in `roles/`. Returns the project folder. If the role cannot be
 * created, the folder created here is removed again, so no half-made project is left behind.
 */
export async function createProject(
  deps: CreateProjectDeps,
  input: CreateProjectInput,
): Promise<string> {
  const { parent, name, role } = input
  if (!PROJECT_NAME.test(name) || name.endsWith(' ') || name.endsWith('.')) {
    throw new CreateProjectError('invalid-name', name)
  }
  if (!ROLE_NAME.test(role)) throw new CreateProjectError('invalid-role', role)
  if (
    !isAbsolute(parent) ||
    !(await stat(parent).then(
      (s) => s.isDirectory(),
      () => false,
    ))
  ) {
    throw new CreateProjectError('bad-parent', parent)
  }

  const galaxy = await deps.locateTool('ansible-galaxy')
  if (!galaxy) throw new CreateProjectError('galaxy-missing')

  const root = join(parent, name)
  try {
    // Not recursive: an existing folder or file of that name must fail, not be reused.
    await mkdir(root)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST')
      throw new CreateProjectError('exists', root)
    throw error
  }

  try {
    await writeFile(join(root, 'ansible.cfg'), ANSIBLE_CFG, { flag: 'wx' })
    await mkdir(join(root, 'roles'))
    const controller = await deps.controller()
    const result = await controller.run(galaxy, ['role', 'init', '--init-path', 'roles', role], {
      cwd: root,
      env: { ...(await deps.toolEnv()), NO_COLOR: '1' },
      timeoutMs: 60_000,
    })
    if (result.exitCode !== 0) {
      throw new CreateProjectError('galaxy-failed', (result.stderr || result.stdout).trim())
    }
  } catch (error) {
    await rm(root, { recursive: true, force: true })
    throw error
  }
  return root
}
