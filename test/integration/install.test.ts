import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { InstallEvent } from '@shared/bridge/install'
import { buildToolEnv } from '../../src/main/bridge/login-env'
import { LocalController } from '../../src/main/bridge/local-controller'
import { choosePlan, gatherFacts, runInstall } from '../../src/main/bridge/installer'
import { detectEnvironment } from '../../src/main/bridge/detect'
import { isCI } from './helpers'

/**
 * Installs ansible-core into a fresh venv from PyPI for real. Needs network and takes a minute or
 * two, so it runs only on the Linux CI runner (which has Python 3.10+ with venv), never locally.
 */
describe.skipIf(!isCI || process.platform !== 'linux')('Ansible installation (venv)', () => {
  it('installs Ansible into a private venv and finds it afterwards', async () => {
    const venvDir = join(await mkdtemp(join(tmpdir(), 'playwerk-venv-')), 'ansible-venv')
    const env = await buildToolEnv()
    const controller = new LocalController(env)

    const planned = choosePlan(await gatherFacts(controller, 'linux'), venvDir)
    expect(planned.plan.method).toBe('venv')

    const events: InstallEvent[] = []
    await runInstall(controller, planned, { env, venvDir, onEvent: (event) => events.push(event) })

    const done = events.find((event) => event.type === 'done')
    expect(done).toMatchObject({ outcome: 'success' })
    expect(events.filter((event) => event.type === 'step')).toHaveLength(2)

    // The tools come from the venv, even when the machine has another Ansible on PATH.
    const report = await detectEnvironment(controller, { binDir: join(venvDir, 'bin') })
    expect(report.ready).toBe(true)
    expect(report.tools.find((tool) => tool.name === 'ansible-playbook')?.path).toBe(
      join(venvDir, 'bin', 'ansible-playbook'),
    )
    expect(report.tools.find((tool) => tool.name === 'ansible-lint')?.state).toBe('ok')
  }, 600_000)
})
