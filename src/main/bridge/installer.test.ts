import { chmod, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { EnvironmentReport, ToolReport } from '@shared/bridge/environment'
import type { InstallEvent } from '@shared/bridge/install'
import type { Controller, RunResult } from './controller'
import { LocalController } from './local-controller'
import {
  chooseRepairPlan,
  choosePlan,
  displayCommand,
  gatherFacts,
  runInstall,
  type InstallFacts,
  type PlannedInstall,
} from './installer'

const venvDir = '/data/ansible-venv'
const python = (minor: number, venvOk = true, path = `/usr/bin/python3.${minor}`) => ({
  path,
  major: 3,
  minor,
  venvOk,
})
const facts = (overrides: Partial<InstallFacts>): InstallFacts => ({
  platform: 'linux',
  pythons: [],
  ...overrides,
})

describe('choosePlan', () => {
  describe('macOS', () => {
    it('uses Homebrew when it is there', () => {
      const { plan, steps } = choosePlan(
        facts({ platform: 'darwin', brew: '/opt/homebrew/bin/brew', pythons: [python(9)] }),
        venvDir,
      )
      expect(plan).toEqual({
        method: 'homebrew',
        needsAdmin: false,
        steps: [{ command: 'brew install ansible ansible-lint', privileged: false }],
      })
      expect(steps[0]).toMatchObject({ cmd: '/opt/homebrew/bin/brew' })
    })

    it('falls back to the venv with a new enough Python', () => {
      const { plan } = choosePlan(facts({ platform: 'darwin', pythons: [python(12)] }), venvDir)
      expect(plan.method).toBe('venv')
    })

    it('does not use the system Python 3.9, which cannot run ansible-core 2.17', () => {
      const { plan, steps } = choosePlan(
        facts({ platform: 'darwin', pythons: [python(9)] }),
        venvDir,
      )
      expect(plan).toMatchObject({ method: 'manual', reason: 'install-homebrew' })
      expect(steps).toEqual([])
      expect((plan as { command?: string }).command).toContain('Homebrew/install')
    })
  })

  describe('Linux', () => {
    it('builds a venv with the newest suitable Python, without asking for a password', () => {
      const { plan, steps } = choosePlan(
        facts({ pythons: [python(10), python(12), python(11)], pkexec: '/usr/bin/pkexec' }),
        venvDir,
      )
      expect(plan).toMatchObject({ method: 'venv', needsAdmin: false })
      expect(steps[0]).toMatchObject({ cmd: '/usr/bin/python3.12', args: ['-m', 'venv', venvDir] })
      expect(steps[1]).toMatchObject({
        cmd: `${venvDir}/bin/python`,
        args: expect.arrayContaining(['ansible-core>=2.17', 'ansible-lint']),
      })
    })

    it('skips a Python whose venv module is missing', () => {
      const { plan, steps } = choosePlan(
        facts({ pythons: [python(12, false), python(11)] }),
        venvDir,
      )
      expect(plan.method).toBe('venv')
      expect(steps[0]?.cmd).toBe('/usr/bin/python3.11')
    })

    it('installs the prerequisites through the system dialog when Python lacks venv', () => {
      const { plan, steps } = choosePlan(
        facts({
          pythons: [python(12, false)],
          pkexec: '/usr/bin/pkexec',
          packageManager: 'apt-get',
        }),
        venvDir,
      )
      expect(plan).toMatchObject({ method: 'venv-with-prerequisites', needsAdmin: true })
      expect(steps.map((step) => step.privileged)).toEqual([true, false, false])
      expect(steps[0]).toMatchObject({ cmd: '/usr/bin/pkexec' })
      expect(displayCommand(steps[0]!)).toBe(
        'pkexec env DEBIAN_FRONTEND=noninteractive apt-get install -y python3 python3-venv python3-pip',
      )
    })

    it('does the same when only a too old Python exists', () => {
      const { plan } = choosePlan(
        facts({ pythons: [python(8)], pkexec: '/usr/bin/pkexec', packageManager: 'dnf' }),
        venvDir,
      )
      expect(plan.method).toBe('venv-with-prerequisites')
    })

    it.each([
      ['apt-get', 'sudo apt install python3 python3-venv python3-pip'],
      ['dnf', 'sudo dnf install python3 python3-pip'],
      ['pacman', 'sudo pacman -S python python-pip'],
      ['zypper', 'sudo zypper install python3 python3-pip'],
    ] as const)(
      'shows the command for %s when no password dialog is available',
      (manager, command) => {
        const { plan } = choosePlan(facts({ packageManager: manager }), venvDir)
        expect(plan).toEqual({ method: 'manual', reason: 'install-python', command })
      },
    )

    it('has nothing to offer without package manager', () => {
      expect(choosePlan(facts({ pkexec: '/usr/bin/pkexec' }), venvDir).plan).toEqual({
        method: 'manual',
        reason: 'install-python',
      })
    })
  })

  it('does not install on other platforms', () => {
    expect(choosePlan(facts({ platform: 'win32' }), venvDir).plan).toMatchObject({
      method: 'manual',
      reason: 'unsupported-platform',
    })
  })
})

describe('displayCommand', () => {
  it('shows the program by name and quotes arguments that need it', () => {
    expect(
      displayCommand({
        cmd: '/usr/bin/python3.12',
        args: ['-m', 'pip', 'install', 'ansible-core>=2.17', "it's"],
        privileged: false,
      }),
    ).toBe(`python3.12 -m pip install 'ansible-core>=2.17' 'it'\\''s'`)
  })
})

/** A controller whose tools answer from a table; everything else is "not installed". */
function fakeController(
  tools: Record<string, { path?: string; stdout?: string; exitCode?: number }>,
): Controller {
  return {
    kind: 'local',
    which: (tool) => Promise.resolve(tools[tool]?.path),
    run: (cmd) => {
      const entry = Object.values(tools).find((tool) => tool.path === cmd)
      return Promise.resolve({
        exitCode: entry?.exitCode ?? 0,
        stdout: entry?.stdout ?? '',
      } as RunResult)
    },
    toControllerPath: (path) => Promise.resolve(path),
    realPath: (path) => Promise.resolve(path),
  }
}

describe('gatherFacts', () => {
  it('finds brew, probes Pythons and detects venv support from the exit code', async () => {
    const result = await gatherFacts(
      fakeController({
        brew: { path: '/opt/homebrew/bin/brew' },
        python3: { path: '/usr/bin/python3', stdout: '3 9\n' },
        'python3.12': { path: '/opt/homebrew/bin/python3.12', stdout: '3 12\n', exitCode: 1 },
      }),
      'darwin',
    )
    expect(result).toEqual({
      platform: 'darwin',
      brew: '/opt/homebrew/bin/brew',
      pythons: [
        { path: '/opt/homebrew/bin/python3.12', major: 3, minor: 12, venvOk: false },
        { path: '/usr/bin/python3', major: 3, minor: 9, venvOk: true },
      ],
    })
  })

  it('finds pkexec and the first package manager on Linux, and ignores brew', async () => {
    const result = await gatherFacts(
      fakeController({
        brew: { path: '/home/linuxbrew/bin/brew' },
        pkexec: { path: '/usr/bin/pkexec' },
        dnf: { path: '/usr/bin/dnf' },
        zypper: { path: '/usr/bin/zypper' },
      }),
      'linux',
    )
    expect(result).toEqual({
      platform: 'linux',
      pkexec: '/usr/bin/pkexec',
      packageManager: 'dnf',
      pythons: [],
    })
  })

  it('ignores a Python that prints nothing useful', async () => {
    const result = await gatherFacts(
      fakeController({ python3: { path: '/usr/bin/python3', stdout: 'garbage' } }),
      'linux',
    )
    expect(result.pythons).toEqual([])
  })
})

describe('runInstall', () => {
  async function script(body: string): Promise<string> {
    const dir = await mkdtemp(join(tmpdir(), 'playwerk-install-'))
    const path = join(dir, 'step')
    await writeFile(path, `#!/bin/sh\n${body}\n`)
    await chmod(path, 0o755)
    return path
  }

  const env = { PATH: process.env['PATH'] ?? '/usr/bin:/bin' }
  const planned = (steps: { cmd: string; privileged?: boolean }[]): PlannedInstall => ({
    plan: { method: 'venv', needsAdmin: false, steps: [] },
    steps: steps.map((step) => ({ cmd: step.cmd, args: [], privileged: step.privileged ?? false })),
  })

  async function run(
    steps: PlannedInstall,
    options: { signal?: AbortSignal; stepTimeoutMs?: number } = {},
  ): Promise<InstallEvent[]> {
    const events: InstallEvent[] = []
    await runInstall(new LocalController(env), steps, {
      env,
      venvDir: '/no/such/venv',
      onEvent: (event) => events.push(event),
      ...options,
    })
    return events
  }

  it('reports steps and output lines, then verifies', async () => {
    const first = await script('echo one; echo two >&2')
    const second = await script('echo three')
    const events = await run(planned([{ cmd: first }, { cmd: second }]))

    expect(events.filter((event) => event.type === 'step')).toMatchObject([
      { index: 0, total: 2, command: 'step' },
      { index: 1, total: 2 },
    ])
    expect(events.filter((event) => event.type === 'log')).toEqual([
      { type: 'log', stream: 'stdout', line: 'one' },
      { type: 'log', stream: 'stderr', line: 'two' },
      { type: 'log', stream: 'stdout', line: 'three' },
    ])
    // Nothing of Ansible exists on the fake venv path or in the test PATH's right places,
    // so the final check cannot succeed; what matters is that it ran and reported.
    // The check at the end is announced, so the UI can keep showing that something is running.
    expect(events.at(-2)).toEqual({ type: 'verifying' })
    const last = events.at(-1)
    expect(last?.type).toBe('done')
    expect(last).toHaveProperty('report')
    expect(events.filter((event) => event.type === 'done')).toHaveLength(1)
  })

  it('stops at the first failing step', async () => {
    const failing = await script('echo broken >&2; exit 3')
    const never = await script('echo should-not-run')
    const events = await run(planned([{ cmd: failing }, { cmd: never }]))
    expect(events.at(-1)).toEqual({ type: 'done', outcome: 'failed' })
    expect(JSON.stringify(events)).not.toContain('should-not-run')
  })

  it.each([126, 127])(
    'treats exit %i of a privileged step as a denied password dialog',
    async (code) => {
      const denied = await script(`exit ${code}`)
      const events = await run(planned([{ cmd: denied, privileged: true }]))
      expect(events.at(-1)).toEqual({ type: 'done', outcome: 'admin-denied' })
    },
  )

  it('does not mistake exit 127 of a normal step for a denied dialog', async () => {
    const missing = await script('exit 127')
    const events = await run(planned([{ cmd: missing }]))
    expect(events.at(-1)).toEqual({ type: 'done', outcome: 'failed' })
  })

  it('reports a command that cannot be started as failed', async () => {
    const events = await run(planned([{ cmd: '/no/such/program' }]))
    expect(events.at(-1)).toEqual({ type: 'done', outcome: 'failed' })
    expect(events.some((event) => event.type === 'log' && event.stream === 'stderr')).toBe(true)
  })

  it('can be cancelled', async () => {
    const slow = await script('sleep 30')
    const abort = new AbortController()
    setTimeout(() => abort.abort(), 300)
    const started = Date.now()
    const events = await run(planned([{ cmd: slow }]), { signal: abort.signal })
    expect(events.at(-1)).toEqual({ type: 'done', outcome: 'cancelled' })
    expect(Date.now() - started).toBeLessThan(10_000)
  })

  it('stops a step that takes too long', async () => {
    const slow = await script('sleep 30')
    const events = await run(planned([{ cmd: slow }]), { stepTimeoutMs: 300 })
    expect(events.at(-1)).toEqual({ type: 'done', outcome: 'failed' })
  })
})

describe('chooseRepairPlan', () => {
  const tool = (
    name: ToolReport['name'],
    state: ToolReport['state'],
    origin: NonNullable<ToolReport['origin']>,
  ): ToolReport => ({ name, state, origin, path: `/x/${name}` })
  const report = (...tools: ToolReport[]): EnvironmentReport => ({
    controller: 'local',
    tools,
    minAnsibleCore: '2.17',
    ready: false,
  })
  const withBrew = facts({ platform: 'darwin', brew: '/opt/homebrew/bin/brew' })

  it('reinstalls the Homebrew formula of a broken tool', () => {
    const { plan, steps } = chooseRepairPlan(
      report(tool('ansible-lint', 'broken', 'homebrew'), tool('ansible', 'ok', 'homebrew')),
      withBrew,
      venvDir,
    )
    expect(plan).toEqual({
      method: 'repair-homebrew',
      needsAdmin: false,
      steps: [{ command: 'brew reinstall ansible-lint', privileged: false }],
    })
    expect(steps[0]?.cmd).toBe('/opt/homebrew/bin/brew')
  })

  it('maps all ansible-core tools to the one "ansible" formula, once', () => {
    const { plan } = chooseRepairPlan(
      report(
        tool('ansible-playbook', 'broken', 'homebrew'),
        tool('ansible-doc', 'broken', 'homebrew'),
        tool('ansible-lint', 'broken', 'homebrew'),
      ),
      withBrew,
      venvDir,
    )
    expect(plan).toMatchObject({
      steps: [{ command: 'brew reinstall ansible ansible-lint' }],
    })
  })

  it('upgrades outdated formulae instead of reinstalling them', () => {
    const { plan } = chooseRepairPlan(
      report(tool('ansible', 'outdated', 'homebrew'), tool('ansible-lint', 'broken', 'homebrew')),
      withBrew,
      venvDir,
    )
    expect(plan).toMatchObject({
      method: 'repair-homebrew',
      steps: [{ command: 'brew reinstall ansible-lint' }, { command: 'brew upgrade ansible' }],
    })
  })

  it("rebuilds Playwerk's own venv from scratch", () => {
    const { plan, steps } = chooseRepairPlan(
      report(tool('ansible-playbook', 'broken', 'managed')),
      facts({ pythons: [python(12)] }),
      venvDir,
    )
    expect(plan).toMatchObject({ method: 'repair-venv', needsAdmin: false })
    expect(steps[0]).toMatchObject({ args: ['-m', 'venv', '--clear', venvDir] })
    expect(steps).toHaveLength(2)
  })

  it('does not touch tools Playwerk did not install', () => {
    const { plan, steps } = chooseRepairPlan(
      report(tool('ansible-lint', 'broken', 'other')),
      withBrew,
      venvDir,
    )
    expect(plan).toEqual({ method: 'manual', reason: 'repair-unsupported' })
    expect(steps).toEqual([])
  })

  it('does not repair Git, and has nothing to do when everything is fine', () => {
    expect(
      chooseRepairPlan(report(tool('git', 'broken', 'homebrew')), withBrew, venvDir).plan.method,
    ).toBe('manual')
    expect(
      chooseRepairPlan(report(tool('ansible', 'ok', 'homebrew')), withBrew, venvDir).plan.method,
    ).toBe('manual')
  })

  it('is manual when Homebrew itself is missing, or the venv has no Python to rebuild with', () => {
    expect(
      chooseRepairPlan(report(tool('ansible-lint', 'broken', 'homebrew')), facts({}), venvDir).plan
        .method,
    ).toBe('manual')
    expect(
      chooseRepairPlan(
        report(tool('ansible', 'broken', 'managed')),
        facts({ pythons: [python(9)] }),
        venvDir,
      ).plan.method,
    ).toBe('manual')
  })
})
