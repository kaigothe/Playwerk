import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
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
})
