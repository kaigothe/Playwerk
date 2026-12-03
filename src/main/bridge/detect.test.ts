import { describe, expect, it } from 'vitest'
import { compareVersions, MIN_ANSIBLE_CORE } from '@shared/bridge/environment'
import type { Controller, RunResult } from './controller'
import { detectEnvironment, parseToolVersion } from './detect'

describe('parseToolVersion', () => {
  it.each([
    ['ansible', 'ansible [core 2.17.1]\n  config file = None\n', '2.17.1'],
    ['ansible-playbook', 'ansible-playbook [core 2.22.0rc1]\n', '2.22.0rc1'],
    [
      'ansible-lint',
      'ansible-lint 24.9.2 using ansible-core:2.17.5 ansible-compat:24.9.1\n',
      '24.9.2',
    ],
    ['git', 'git version 2.43.0\n', '2.43.0'],
    ['git', 'git version 2.39.5 (Apple Git-154)\n', '2.39.5'],
  ] as const)('%s', (tool, output, expected) => {
    expect(parseToolVersion(tool, output)).toBe(expected)
  })

  it('reads the version of coloured output, as ansible-lint prints it when colour is forced', () => {
    const coloured =
      'ansible-lint \u001b[1;36m26.11.1\u001b[0m using\u001b[2m ansible-core:\u001b[1;36m2.22.0\u001b[0m ansible-compat:\u001b[1;36m26.11.1\u001b[0m\u001b[0m\n'
    expect(parseToolVersion('ansible-lint', coloured)).toBe('26.11.1')
    expect(
      parseToolVersion('ansible', '\u001b[1mansible\u001b[0m [core \u001b[1;36m2.18.1\u001b[0m]'),
    ).toBe('2.18.1')
  })

  it('does not accept the pre-core format of ansible 2.9', () => {
    expect(parseToolVersion('ansible', 'ansible 2.9.27\n')).toBeUndefined()
  })
})

describe('compareVersions', () => {
  it.each([
    ['2.17.1', '2.17', 1],
    ['2.17', '2.17.0', 0],
    ['2.9.27', '2.17', -1],
    ['2.22.0rc1', '2.17', 1],
    ['10.0', '9.9', 1],
  ])('%s vs %s', (a, b, expected) => {
    expect(compareVersions(a, b)).toBe(expected)
  })
})

/** A controller with a fixed set of installed tools, each answering `--version`. */
function fakeController(
  installed: Record<string, { stdout?: string; exitCode?: number; throws?: boolean }>,
): Controller {
  return {
    kind: 'local',
    which: (tool) => {
      const name = tool.split('/').pop()!
      return Promise.resolve(name in installed ? `/fake/bin/${name}` : undefined)
    },
    run: (cmd) => {
      const tool = installed[cmd.split('/').pop()!]!
      if (tool.throws) return Promise.reject(new Error('boom'))
      return Promise.resolve({
        exitCode: tool.exitCode ?? 0,
        stdout: tool.stdout ?? '',
      } as RunResult)
    },
    toControllerPath: (path) => Promise.resolve(path),
    realPath: (path) => Promise.resolve(path),
  }
}

const core = (version: string) => ({ stdout: `ansible [core ${version}]\n` })
const allAnsible = (version: string) =>
  Object.fromEntries(
    ['ansible', 'ansible-playbook', 'ansible-inventory', 'ansible-doc', 'ansible-vault'].map(
      (name) => [name, core(version)],
    ),
  )

describe('detectEnvironment', () => {
  it('says where the tools run, from the controller', async () => {
    const report = await detectEnvironment(fakeController(allAnsible('2.18.1')))
    expect(report.controller).toBe('local')
    const wsl = { ...fakeController(allAnsible('2.18.1')), kind: 'wsl' as const }
    expect((await detectEnvironment(wsl)).controller).toBe('wsl')
  })

  it('is ready when all required tools are found and recent enough', async () => {
    const report = await detectEnvironment(
      fakeController({
        ...allAnsible('2.18.1'),
        'ansible-lint': { stdout: 'ansible-lint 24.9.2 using ansible-core:2.18.1\n' },
        git: { stdout: 'git version 2.43.0\n' },
      }),
    )
    expect(report.ready).toBe(true)
    expect(report.minAnsibleCore).toBe(MIN_ANSIBLE_CORE)
    expect(report.tools.every((tool) => tool.state === 'ok')).toBe(true)
    expect(report.tools.find((tool) => tool.name === 'git')).toMatchObject({
      version: '2.43.0',
      path: '/fake/bin/git',
    })
  })

  it('reports missing tools; missing ansible-lint and git do not block', async () => {
    const report = await detectEnvironment(fakeController(allAnsible('2.18.1')))
    expect(report.ready).toBe(true)
    expect(
      report.tools.filter((tool) => tool.state === 'missing').map((tool) => tool.name),
    ).toEqual(['ansible-lint', 'git'])
  })

  it('is not ready without ansible-playbook', async () => {
    const installed = allAnsible('2.18.1')
    delete installed['ansible-playbook']
    const report = await detectEnvironment(fakeController(installed))
    expect(report.ready).toBe(false)
    expect(report.tools.find((tool) => tool.name === 'ansible-playbook')?.state).toBe('missing')
  })

  it('marks ansible-core older than the minimum as outdated and not ready', async () => {
    const report = await detectEnvironment(fakeController(allAnsible('2.12.0')))
    expect(report.ready).toBe(false)
    expect(report.tools.find((tool) => tool.name === 'ansible')).toMatchObject({
      state: 'outdated',
      version: '2.12.0',
    })
  })

  it('does not hold ansible-lint or git to the ansible-core minimum', async () => {
    const report = await detectEnvironment(
      fakeController({
        ...allAnsible('2.18.1'),
        'ansible-lint': { stdout: 'ansible-lint 6.0.0 using ansible-core:2.18.1\n' },
        git: { stdout: 'git version 2.1.0\n' },
      }),
    )
    expect(report.tools.find((tool) => tool.name === 'ansible-lint')?.state).toBe('ok')
    expect(report.tools.find((tool) => tool.name === 'git')?.state).toBe('ok')
  })

  it.each([
    ['exits with an error', { exitCode: 1 }],
    ['prints something unexpected', { stdout: 'hello' }],
    ['cannot be started', { throws: true }],
  ])('marks a tool that %s as broken', async (_name, behaviour) => {
    const report = await detectEnvironment(
      fakeController({ ...allAnsible('2.18.1'), 'ansible-doc': behaviour }),
    )
    expect(report.ready).toBe(false)
    expect(report.tools.find((tool) => tool.name === 'ansible-doc')).toMatchObject({
      state: 'broken',
      path: '/fake/bin/ansible-doc',
    })
  })

  it('prefers a tool from the configured folder (venv, pipx)', async () => {
    const searched: string[] = []
    const controller = fakeController(allAnsible('2.18.1'))
    const which = controller.which.bind(controller)
    controller.which = (tool) => {
      searched.push(tool)
      return which(tool)
    }
    await detectEnvironment(controller, { binDir: '/home/kai/.venv/bin/' })
    expect(searched[0]).toBe('/home/kai/.venv/bin/ansible')
  })
})

describe('why a tool counts as broken', () => {
  const answer = (overrides: Partial<RunResult>) =>
    ({ exitCode: 0, stdout: '', stderr: '', timedOut: false, ...overrides }) as RunResult

  function controllerFor(
    runs: RunResult[],
    options: { realPath?: string } = {},
  ): { controller: Controller; calls: () => number } {
    let calls = 0
    return {
      calls: () => calls,
      controller: {
        kind: 'local',
        which: (tool) =>
          Promise.resolve(tool === 'ansible-lint' ? '/opt/homebrew/bin/ansible-lint' : undefined),
        run: () => Promise.resolve(runs[Math.min(calls++, runs.length - 1)]!),
        toControllerPath: (path) => Promise.resolve(path),
        realPath: (path) => Promise.resolve(options.realPath ?? path),
      },
    }
  }

  const lint = async (controller: Controller, binDir?: string) =>
    (await detectEnvironment(controller, binDir ? { binDir } : {})).tools.find(
      (tool) => tool.name === 'ansible-lint',
    )!

  it('names the exit code and the first line of the error', async () => {
    const { controller } = controllerFor([
      answer({
        exitCode: 1,
        stderr: '\nTraceback (most recent call last):\n  File "x"\nImportError: no module',
      }),
    ])
    expect(await lint(controller)).toMatchObject({
      state: 'broken',
      detail: 'exit code 1: Traceback (most recent call last):',
    })
  })

  it('keeps colour codes out of the reason shown to the user', async () => {
    const { controller } = controllerFor([answer({ stdout: '\u001b[31mboom\u001b[0m\n' })])
    expect(await lint(controller)).toMatchObject({ detail: 'unexpected output: boom' })
  })

  it('names unexpected output', async () => {
    const { controller } = controllerFor([answer({ stdout: 'hello there\n' })])
    expect(await lint(controller)).toMatchObject({
      state: 'broken',
      detail: 'unexpected output: hello there',
    })
  })

  it('tries again with more time when the first start is slow, and succeeds', async () => {
    const { controller, calls } = controllerFor([
      answer({ timedOut: true, exitCode: null }),
      answer({ stdout: 'ansible-lint 26.11.1 using ansible-core:2.22.0\n' }),
    ])
    expect(await lint(controller)).toMatchObject({ state: 'ok', version: '26.11.1' })
    expect(calls()).toBe(2)
  })

  it('gives up after the second timeout and says so', async () => {
    const { controller } = controllerFor([answer({ timedOut: true, exitCode: null })])
    expect(await lint(controller)).toMatchObject({
      state: 'broken',
      detail: 'no answer after 60 seconds',
    })
  })

  it('does not try again after a real failure', async () => {
    const { controller, calls } = controllerFor([answer({ exitCode: 2, stderr: 'bad' })])
    await lint(controller)
    expect(calls()).toBe(1)
  })

  it.each([
    ['/opt/homebrew/Cellar/ansible-lint/26.11.1/bin/ansible-lint', undefined, 'homebrew'],
    ['/usr/local/pipx/bin/ansible-lint', undefined, 'other'],
  ])('recognises the origin from %s', async (realPath, binDir, origin) => {
    const { controller } = controllerFor([answer({ exitCode: 1 })], { realPath })
    expect(await lint(controller, binDir)).toMatchObject({ origin })
  })

  it("recognises Playwerk's own venv", async () => {
    const controller: Controller = {
      ...controllerFor([answer({ exitCode: 1 })]).controller,
      which: (tool) => Promise.resolve(tool === '/data/venv/bin/ansible-lint' ? tool : undefined),
    }
    expect(await lint(controller, '/data/venv/bin')).toMatchObject({ origin: 'managed' })
  })
})
