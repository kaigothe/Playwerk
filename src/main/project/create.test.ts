import { mkdir, mkdtemp, readFile, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import type { Controller, RunResult } from '../bridge/controller'
import { ANSIBLE_CFG, createProject, CreateProjectError, type CreateProjectDeps } from './create'

let parent: string
let calls: { cmd: string; args: readonly string[]; cwd?: string }[]

function result(exitCode: number, stderr = ''): RunResult {
  return {
    exitCode,
    signal: null,
    stdout: '',
    stderr,
    truncated: false,
    timedOut: false,
    aborted: false,
    durationMs: 1,
  }
}

/** A controller that behaves like `ansible-galaxy role init --init-path roles <role>`. */
function deps(options: { tool?: string | undefined; exitCode?: number } = {}): CreateProjectDeps {
  const controller = {
    run: async (cmd: string, args: readonly string[], opts?: { cwd?: string }) => {
      calls.push({ cmd, args, ...(opts?.cwd !== undefined && { cwd: opts.cwd }) })
      const code = options.exitCode ?? 0
      if (code === 0 && opts?.cwd) {
        await mkdir(join(opts.cwd, args[3] ?? '', args[4] ?? '', 'tasks'), { recursive: true })
      }
      return result(code, code === 0 ? '' : 'boom')
    },
  } as unknown as Controller
  return {
    controller: async () => controller,
    locateTool: async () => ('tool' in options ? options.tool : '/usr/bin/ansible-galaxy'),
    toolEnv: async () => ({}),
  }
}

beforeEach(async () => {
  parent = await mkdtemp(join(tmpdir(), 'playwerk-create-'))
  calls = []
})

describe('createProject', () => {
  it('creates the folder, ansible.cfg and the first role', async () => {
    const root = await createProject(deps(), { parent, name: 'mein-projekt', role: 'webserver' })
    expect(root).toBe(join(parent, 'mein-projekt'))
    expect(await readFile(join(root, 'ansible.cfg'), 'utf8')).toBe(ANSIBLE_CFG)
    expect((await stat(join(root, 'roles', 'webserver', 'tasks'))).isDirectory()).toBe(true)
    expect(calls).toEqual([
      {
        cmd: '/usr/bin/ansible-galaxy',
        args: ['role', 'init', '--init-path', 'roles', 'webserver'],
        cwd: root,
      },
    ])
  })

  it.each(['', '.hidden', '../x', 'a/b', 'a\\b', 'trailing.', 'x'.repeat(101)])(
    'rejects the project name %j',
    async (name) => {
      await expect(createProject(deps(), { parent, name, role: 'r' })).rejects.toMatchObject({
        reason: 'invalid-name',
      })
    },
  )

  it.each(['', '1abc', 'a-b', 'a b', '../x', 'a/b'])('rejects the role name %j', async (role) => {
    await expect(createProject(deps(), { parent, name: 'p', role })).rejects.toMatchObject({
      reason: 'invalid-role',
    })
  })

  it('rejects a relative or missing parent folder', async () => {
    for (const bad of ['relative/dir', join(parent, 'gibt-es-nicht')]) {
      await expect(
        createProject(deps(), { parent: bad, name: 'p', role: 'r' }),
      ).rejects.toMatchObject({ reason: 'bad-parent' })
    }
  })

  it('never touches an existing folder or file', async () => {
    await mkdir(join(parent, 'da'))
    await writeFile(join(parent, 'da', 'wichtig.txt'), 'x')
    await expect(createProject(deps(), { parent, name: 'da', role: 'r' })).rejects.toMatchObject({
      reason: 'exists',
    })
    expect(await readFile(join(parent, 'da', 'wichtig.txt'), 'utf8')).toBe('x')
    expect(calls).toEqual([])
  })

  it('reports a missing ansible-galaxy and creates nothing', async () => {
    await expect(
      createProject(deps({ tool: undefined }), { parent, name: 'p', role: 'r' }),
    ).rejects.toMatchObject({ reason: 'galaxy-missing' })
    await expect(stat(join(parent, 'p'))).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('removes the folder again when ansible-galaxy fails', async () => {
    const attempt = createProject(deps({ exitCode: 1 }), { parent, name: 'p', role: 'r' })
    await expect(attempt).rejects.toBeInstanceOf(CreateProjectError)
    await expect(attempt).rejects.toMatchObject({ reason: 'galaxy-failed' })
    await expect(stat(join(parent, 'p'))).rejects.toMatchObject({ code: 'ENOENT' })
  })
})
