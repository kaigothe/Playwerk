import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { HostTestResult } from '../../src/shared/inventory'
import { LocalController } from '../../src/main/bridge/local-controller'
import { testConnection } from '../../src/main/inventory/connection-test'
import { execFileAsync, repoRoot } from './helpers'

const inventory = resolve(repoRoot, 'test/hosts/inventory.yml')

/** Needs the Docker test hosts: `npm run test:hosts:up`, then `PLAYWERK_TEST_HOSTS=1 npm test`. */
describe.runIf(process.env['PLAYWERK_TEST_HOSTS'] === '1')('SSH test hosts', () => {
  it('reaches every host with Python', async () => {
    const { stdout } = await execFileAsync('ansible', [
      '-i',
      inventory,
      'with_python',
      '-m',
      'ping',
    ])
    expect(stdout).toMatch(/th-debian \| SUCCESS/)
    expect(stdout).toMatch(/th-rocky \| SUCCESS/)
  })

  it('reports a missing Python interpreter', async () => {
    const result = await execFileAsync('ansible', [
      '-i',
      inventory,
      'without_python',
      '-m',
      'ping',
    ]).catch((error: { stdout: string; code: number }) => error)

    expect(result).toHaveProperty('code')
    expect((result as { stdout: string }).stdout).toMatch(/th-nopython \| FAILED/)
    expect((result as { stdout: string }).stdout.toLowerCase()).toContain('python')
  })

  it('has zsh installed on every host with Python', async () => {
    const { stdout } = await execFileAsync('ansible', [
      '-i',
      inventory,
      'with_python',
      '-m',
      'ansible.builtin.command',
      '-a',
      'zsh --version',
    ])
    expect(stdout.match(/zsh \d/g)).toHaveLength(2)
  })

  it('the connection test tells reachable hosts, a host without Python and a closed port apart', async () => {
    const env = process.env as Record<string, string>
    const controller = new LocalController(env)
    const results = new Map<string, HostTestResult>()
    await testConnection(
      {
        getRoot: () => Promise.resolve(repoRoot),
        controller: () => Promise.resolve(controller),
        locateTool: (tool) => controller.which(tool),
        toolEnv: () => Promise.resolve(env),
        vault: { session: () => Promise.resolve(undefined) },
        callbackPluginsDir: resolve(repoRoot, 'resources/ansible/callback_plugins'),
      },
      'test/hosts/inventory.yml',
      'all',
      (event) => {
        if (event.type === 'result') results.set(event.result.host, event.result)
      },
    )
    expect(results.get('th-debian')).toEqual({ host: 'th-debian', outcome: 'reachable' })
    expect(results.get('th-rocky')).toEqual({ host: 'th-rocky', outcome: 'reachable' })
    expect(results.get('th-nopython')).toMatchObject({ outcome: 'failed', reason: 'no-python' })

    // A port where nothing listens: the same inventory with a wrong port for one host.
    const closed = new Map<string, HostTestResult>()
    await testConnection(
      {
        getRoot: () => Promise.resolve(repoRoot),
        controller: () => Promise.resolve(controller),
        locateTool: (tool) => controller.which(tool),
        toolEnv: () => Promise.resolve({ ...env, ANSIBLE_SSH_ARGS: '' }),
        vault: { session: () => Promise.resolve(undefined) },
        callbackPluginsDir: resolve(repoRoot, 'resources/ansible/callback_plugins'),
      },
      'test/hosts/closed-port.yml',
      'all',
      (event) => {
        if (event.type === 'result') closed.set(event.result.host, event.result)
      },
    )
    expect(closed.get('th-closed')).toMatchObject({ outcome: 'failed', reason: 'refused' })
  }, 180_000)
})
