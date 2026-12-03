import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { AnsibleEvent } from '@shared/bridge/events'
import { runAnsible } from '../../src/main/bridge/ansible-runner'
import { detectEnvironment } from '../../src/main/bridge/detect'
import { LocalController } from '../../src/main/bridge/local-controller'
import { fixtureProject, hasCommand, isCI, repoRoot } from './helpers'

const pluginsDir = resolve(repoRoot, 'resources/ansible/callback_plugins')
const ansibleAvailable = (await hasCommand('ansible-playbook')) && (await hasCommand('ansible'))
const env = process.env as Record<string, string>
const controller = new LocalController(env)

type Of<T extends AnsibleEvent['type']> = Extract<AnsibleEvent, { type: T }>

async function run(tool: 'ansible-playbook' | 'ansible', args: string[]) {
  const events: AnsibleEvent[] = []
  const raw: string[] = []
  const result = await runAnsible(
    controller,
    {
      tool,
      args,
      cwd: fixtureProject,
      callbackPluginsDir: pluginsDir,
      timeoutMs: 120_000,
      onEvent: (event) => events.push(event),
      onRawLine: (line) => raw.push(line),
    },
    env,
  )
  return { result, events, raw }
}

describe('callback plugin', () => {
  it('is valid Python', () => {
    execFileSync('python3', [
      '-c',
      `import ast,sys; ast.parse(open(sys.argv[1]).read())`,
      join(pluginsDir, 'playwerk.py'),
    ])
  })
})

/** Needs ansible-core. Skipped locally when it is missing, never in CI. */
describe.skipIf(!ansibleAvailable && !isCI)('Ansible bridge', () => {
  it('reports every kind of result of a playbook as events', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'playwerk-bridge-'))
    const target = join(dir, 'target.txt')
    const { result, events, raw } = await run('ansible-playbook', [
      'playbooks/events.yml',
      '--diff',
      '-e',
      `playwerk_target=${target}`,
    ])

    expect(result.exitCode).toBe(0)
    // Everything on stdout was an event; nothing fell through as unparsed text.
    expect(raw.filter((line) => line.startsWith('{'))).toEqual([])

    expect(events[0]).toMatchObject({ type: 'playbook-start' })
    expect(events.find((event) => event.type === 'play-start')).toMatchObject({
      play: 'Event sample',
      hosts: 'localhost',
    })

    const results = events.filter(
      (event): event is Of<'host-result'> => event.type === 'host-result',
    )
    const statusOf = (task: string) =>
      results
        .filter((entry) => entry.task === task && entry.item === undefined)
        .map((entry) => entry.status)
    expect(statusOf('Say hello')).toEqual(['ok'])
    expect(statusOf('Write a file')).toEqual(['changed'])
    expect(statusOf('Skipped on purpose')).toEqual(['skipped'])
    expect(results.find((entry) => entry.task === 'Fails but the run goes on')).toMatchObject({
      status: 'failed',
      ignored: true,
      msg: 'failed on purpose',
    })
    expect(results.filter((entry) => entry.item !== undefined).map((entry) => entry.item)).toEqual([
      'alpha',
      'beta',
    ])

    // Results of a task carry the id of the task-start before them.
    const starts = events.filter((event): event is Of<'task-start'> => event.type === 'task-start')
    expect(starts.map((start) => start.task)).toEqual([
      'Say hello',
      'Write a file',
      'Skipped on purpose',
      'Fails but the run goes on',
      'Loop over names',
      'Hidden secret',
    ])
    const writeStart = starts.find((start) => start.task === 'Write a file')!
    expect(results.find((entry) => entry.task === 'Write a file')?.taskId).toBe(writeStart.taskId)
    expect(writeStart.action).toBe('ansible.builtin.copy')

    const diff = events.find((event): event is Of<'diff'> => event.type === 'diff')
    expect(diff).toMatchObject({ task: 'Write a file', host: 'localhost' })
    expect(diff?.diffs[0]).toMatchObject({ before: '', after: 'hello from playwerk\n' })
    expect(await readFile(target, 'utf8')).toBe('hello from playwerk\n')

    const stats = events.find((event): event is Of<'stats'> => event.type === 'stats')
    expect(stats?.hosts['localhost']).toMatchObject({
      ok: 5,
      changed: 1,
      skipped: 1,
      ignored: 1,
      failures: 0,
    })
    expect(events.at(-1)?.type).toBe('stats')
  })

  it('does not leak the output of no_log tasks', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'playwerk-bridge-'))
    const { events } = await run('ansible-playbook', [
      'playbooks/events.yml',
      '-e',
      `playwerk_target=${join(dir, 'target.txt')}`,
    ])
    expect(JSON.stringify(events)).not.toContain('top-secret-value')
  })

  it('reports an unreachable host and exit code 4', async () => {
    // Nothing listens on port 1, so the SSH connection is refused.
    const { result, events } = await run('ansible', [
      'ghost',
      '-i',
      'ghost,',
      '-c',
      'ssh',
      '-e',
      'ansible_host=127.0.0.1 ansible_port=1 ansible_ssh_common_args="-o BatchMode=yes"',
      '-m',
      'ping',
      '-T',
      '5',
    ])
    expect(result.exitCode).toBe(4)
    expect(events.find((event) => event.type === 'host-result')).toMatchObject({
      host: 'ghost',
      status: 'unreachable',
    })
  })

  it('reports a failed task and exit code 2', async () => {
    const { result, events } = await run('ansible', [
      'localhost',
      '-i',
      'localhost,',
      '-c',
      'local',
      '-m',
      'ansible.builtin.fail',
    ])
    expect(result.exitCode).toBe(2)
    expect(events.find((event) => event.type === 'host-result')).toMatchObject({
      status: 'failed',
      ignored: false,
    })
  })

  it('reports an ad-hoc command as events too', async () => {
    const { result, events } = await run('ansible', [
      'localhost',
      '-i',
      'localhost,',
      '-c',
      'local',
      '-m',
      'ping',
    ])
    expect(result.exitCode).toBe(0)
    expect(events.map((event) => event.type)).toEqual([
      'playbook-start',
      'play-start',
      'task-start',
      'host-result',
      'stats',
    ])
    expect(events.find((event) => event.type === 'host-result')).toMatchObject({
      host: 'localhost',
      status: 'ok',
      result: { ping: 'pong' },
    })
  })

  it('stops a running playbook when aborted, within seconds', async () => {
    const abort = new AbortController()
    const started = Date.now()
    const promise = runAnsible(
      controller,
      {
        tool: 'ansible',
        args: [
          'localhost',
          '-i',
          'localhost,',
          '-c',
          'local',
          '-m',
          'ansible.builtin.command',
          '-a',
          'sleep 60',
        ],
        cwd: fixtureProject,
        callbackPluginsDir: pluginsDir,
        signal: abort.signal,
        onEvent: (event) => {
          if (event.type === 'task-start') setTimeout(() => abort.abort(), 500)
        },
      },
      env,
    )
    const result = await promise
    expect(result.aborted).toBe(true)
    expect(Date.now() - started).toBeLessThan(20_000)
  })

  it('runs in the project folder, so the project ansible.cfg applies', async () => {
    // No -i: the inventory comes from the project's ansible.cfg, and dev-web-01 exists only there.
    const { result, events } = await run('ansible', ['dev-web-01', '-c', 'local', '-m', 'debug'])
    expect(result.exitCode).toBe(0)
    expect(events.find((event) => event.type === 'host-result')).toMatchObject({
      host: 'dev-web-01',
      status: 'ok',
    })
  })

  it('detects the installed tools', async () => {
    const report = await detectEnvironment(controller)
    expect(report.tools.find((tool) => tool.name === 'ansible-playbook')?.state).not.toBe('missing')
  })
})
