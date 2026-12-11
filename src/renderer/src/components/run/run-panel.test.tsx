import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { AnsibleEvent } from '@shared/bridge/events'
import type { StreamHandlers } from '@shared/ipc/contract'
import type { RunEvent } from '@shared/run'
import { useProjectStore } from '@renderer/stores/project-store'
import type { UserSettings } from '@shared/project'
import { useSettingsStore } from '@renderer/stores/settings-store'
import { useRunStore } from '@renderer/stores/run-store'
import { RunView } from '@renderer/views/run-view'

type WithoutVersion<T> = T extends unknown ? Omit<T, 'v'> : never
const ansible = (event: WithoutVersion<AnsibleEvent>): RunEvent => ({
  type: 'ansible',
  event: { v: 1, ...event } as AnsibleEvent,
})

function setup() {
  vi.spyOn(window.playwerk.workspace, 'list').mockImplementation(({ dir }) =>
    Promise.resolve({
      ok: true,
      value: {
        dir,
        truncated: false,
        entries:
          dir === 'playbooks'
            ? [
                {
                  path: 'playbooks/events.yml',
                  name: 'events.yml',
                  isDirectory: false,
                  isSymlink: false,
                  kind: 'playbook' as const,
                },
                {
                  path: 'playbooks/site.yml',
                  name: 'site.yml',
                  isDirectory: false,
                  isSymlink: false,
                  kind: 'playbook' as const,
                },
              ]
            : [],
      },
    }),
  )
  vi.spyOn(window.playwerk.inventory, 'sources').mockResolvedValue({
    ok: true,
    value: { sources: ['inventory/hosts.yml'], preferred: 'inventory/hosts.yml' },
  })
  vi.spyOn(window.playwerk.inventory, 'load').mockResolvedValue({
    ok: true,
    value: {
      status: 'ok',
      source: 'inventory/hosts.yml',
      model: {
        groups: {
          all: { name: 'all', children: ['dev'], hosts: [], vars: {} },
          dev: { name: 'dev', children: [], hosts: ['dev-1'], vars: {} },
        },
        hosts: { 'dev-1': { name: 'dev-1', groups: ['dev'], vars: {} } },
        roots: ['dev'],
      },
    },
  })
  vi.spyOn(window.playwerk.run, 'listTags').mockResolvedValue({
    ok: true,
    value: { status: 'ok', tags: ['setup', 'web'] },
  })

  let handlers: StreamHandlers<RunEvent> | undefined
  const cancel = vi.fn()
  const start = vi.spyOn(window.playwerk.run, 'start').mockImplementation((_input, given) => {
    handlers = given
    return cancel
  })
  return { start, cancel, emit: (event: RunEvent) => handlers?.onData(event) }
}

beforeEach(() => {
  useRunStore.setState({ run: undefined, forProject: undefined })
  useProjectStore.setState({ project: { path: '/p', name: 'p' } as never })
})

const stats = { ok: 2, changed: 1, failures: 0, unreachable: 0, skipped: 0, rescued: 0, ignored: 0 }

describe('RunPanel', () => {
  it('starts a check with what was chosen in the form, and nothing else', async () => {
    const { start } = setup()
    render(<RunView />)
    await vi.waitFor(() =>
      expect(screen.getByTestId('run-playbook').textContent).toContain('events.yml'),
    )
    await vi.waitFor(() => expect(screen.getByTestId('run-tag-setup')).toBeTruthy())
    await userEvent.selectOptions(screen.getByTestId('run-limit'), 'dev')
    await userEvent.click(screen.getByTestId('run-tag-web'))
    await userEvent.click(screen.getByTestId('run-become'))
    await userEvent.type(screen.getByTestId('run-extra'), 'playwerk_target=/tmp/x')
    await userEvent.click(screen.getByTestId('run-start'))

    expect(start).toHaveBeenCalledWith(
      {
        playbook: 'playbooks/events.yml',
        source: 'inventory/hosts.yml',
        limit: 'dev',
        tags: ['web'],
        skipTags: [],
        mode: 'check',
        diff: false,
        become: true,
        extraVars: { playwerk_target: '/tmp/x' },
        verbosity: 0,
      },
      expect.anything(),
    )
  })

  it('asks before a real run, and does nothing when the answer is no', async () => {
    const { start } = setup()
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    render(<RunView />)
    await vi.waitFor(() =>
      expect(screen.getByTestId('run-playbook').textContent).toContain('events.yml'),
    )
    await userEvent.click(screen.getByTestId('run-mode-run'))
    await userEvent.click(screen.getByTestId('run-start'))
    expect(confirm).toHaveBeenCalledOnce()
    expect(start).not.toHaveBeenCalled()
    confirm.mockReturnValue(true)
    await userEvent.click(screen.getByTestId('run-start'))
    expect(start).toHaveBeenCalledOnce()
    expect(start.mock.calls[0]![0]).toMatchObject({ mode: 'run' })
  })

  it('shows the progress live: tasks, a result per host, the diff of a change, and the summary', async () => {
    const { emit } = setup()
    render(<RunView />)
    await vi.waitFor(() =>
      expect(screen.getByTestId('run-playbook').textContent).toContain('events.yml'),
    )
    await userEvent.click(screen.getByTestId('run-start'))
    expect(screen.getByTestId('run-status').getAttribute('data-phase')).toBe('running')

    emit({ type: 'started', startedAt: Date.now() })
    emit(ansible({ type: 'play-start', play: 'Event sample', hosts: 'dev' }))
    emit(ansible({ type: 'task-start', taskId: 't1', task: 'Write a file', isHandler: false }))
    emit(
      ansible({
        type: 'diff',
        taskId: 't1',
        task: 'Write a file',
        host: 'dev-1',
        diffs: [{ before: 'old', after: 'new' }],
      }),
    )
    emit(
      ansible({
        type: 'host-result',
        taskId: 't1',
        task: 'Write a file',
        host: 'dev-1',
        status: 'changed',
        ignored: false,
        result: { changed: true },
      }),
    )
    const task = await screen.findByTestId('run-task')
    expect(within(task).getByTestId('run-host').getAttribute('data-status')).toBe('changed')
    const diff = within(task).getByTestId('run-diff')
    expect(within(diff).getByText('+new').getAttribute('data-kind')).toBe('add')
    expect(within(diff).getByText('-old').getAttribute('data-kind')).toBe('del')

    emit(ansible({ type: 'stats', hosts: { 'dev-1': stats } }))
    emit({ type: 'finished', exitCode: 0, aborted: false, timedOut: false, durationMs: 2000 })
    await vi.waitFor(() =>
      expect(screen.getByTestId('run-status').getAttribute('data-outcome')).toBe('success'),
    )
    const summary = screen.getByTestId('summary-dev-1')
    expect(summary.querySelector('[data-col="ok"]')!.textContent).toBe('2')
    expect(summary.querySelector('[data-col="changed"]')!.textContent).toBe('1')
  })

  it('explains a connection problem in plain words, and keeps what Ansible said', async () => {
    const { emit } = setup()
    render(<RunView />)
    await vi.waitFor(() =>
      expect(screen.getByTestId('run-playbook').textContent).toContain('events.yml'),
    )
    await userEvent.click(screen.getByTestId('run-start'))
    emit(ansible({ type: 'play-start', play: 'Event sample' }))
    emit(ansible({ type: 'task-start', taskId: 't1', task: 'Gathering Facts', isHandler: false }))
    const fail = (host: string, status: 'unreachable' | 'failed', msg: string) =>
      emit(
        ansible({
          type: 'host-result',
          taskId: 't1',
          task: 'Gathering Facts',
          host,
          status,
          ignored: false,
          msg,
          result: { msg },
        }),
      )
    fail('a', 'unreachable', 'Failed to connect to the host via ssh: Host key verification failed.')
    fail('b', 'unreachable', 'WARNING: REMOTE HOST IDENTIFICATION HAS CHANGED! Offending ECDSA key')
    fail('c', 'unreachable', 'user@c: Permission denied (publickey,password).')
    fail('d', 'failed', 'Something nobody planned for')

    await screen.findAllByTestId('run-host')
    const hints = screen.getAllByTestId('run-failure-hint')
    expect(hints.map((h) => h.getAttribute('data-reason'))).toEqual([
      'host-key-unknown',
      'host-key-changed',
      'auth',
    ])
    expect(hints[0]!.textContent).toContain('known_hosts')
    // Without the learning mode there is no extra explanation.
    expect(screen.queryByTestId('run-failure-learn')).toBeNull()
    expect(hints[0]!.textContent).toContain('Host key verification failed')
    // The unknown failure stays as it was: Ansible's text, no explanation.
    const rows = screen.getAllByTestId('run-host')
    expect(within(rows[3]!).queryByTestId('run-failure-hint')).toBeNull()
    expect(rows[3]!.textContent).toContain('Something nobody planned for')
  })

  it('explains a failure once more in everyday words when the learning mode is on', async () => {
    const { emit } = setup()
    useSettingsStore.setState({ settings: { language: 'de', learnMode: true } as UserSettings })
    render(<RunView />)
    await vi.waitFor(() =>
      expect(screen.getByTestId('run-playbook').textContent).toContain('events.yml'),
    )
    await userEvent.click(screen.getByTestId('run-start'))
    emit(ansible({ type: 'play-start', play: 'Event sample' }))
    emit(ansible({ type: 'task-start', taskId: 't1', task: 'Gathering Facts', isHandler: false }))
    emit(
      ansible({
        type: 'host-result',
        taskId: 't1',
        task: 'Gathering Facts',
        host: 'a',
        status: 'unreachable',
        ignored: false,
        msg: 'Failed to connect to the host via ssh: Host key verification failed.',
        result: {},
      }),
    )
    expect((await screen.findByTestId('run-failure-learn')).textContent).toContain('known_hosts')
    useSettingsStore.setState({ settings: undefined })
  })

  it('shows the same run as a log, which can be copied', async () => {
    const { emit } = setup()
    const copy = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: copy },
      configurable: true,
    })
    render(<RunView />)
    await vi.waitFor(() =>
      expect(screen.getByTestId('run-playbook').textContent).toContain('events.yml'),
    )
    await userEvent.click(screen.getByTestId('run-start'))
    emit(ansible({ type: 'play-start', play: 'Event sample' }))
    emit(ansible({ type: 'task-start', taskId: 't1', task: 'Say hello', isHandler: false }))
    emit({ type: 'raw', line: '[WARNING]: odd', stream: 'stderr' })

    await userEvent.click(screen.getByTestId('run-toggle-log'))
    expect(screen.getByTestId('run-log').textContent).toMatch(
      /PLAY \[Event sample\][\s\S]*TASK \[Say hello\][\s\S]*\[WARNING\]: odd/,
    )
    await userEvent.click(screen.getByTestId('run-copy'))
    expect(copy).toHaveBeenCalledWith(expect.stringContaining('TASK [Say hello]'))
  })

  it('cancels only after the user says yes', async () => {
    const { cancel } = setup()
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    render(<RunView />)
    await vi.waitFor(() =>
      expect(screen.getByTestId('run-playbook').textContent).toContain('events.yml'),
    )
    await userEvent.click(screen.getByTestId('run-start'))
    await userEvent.click(screen.getByTestId('run-cancel'))
    expect(cancel).not.toHaveBeenCalled()
    confirm.mockReturnValue(true)
    await userEvent.click(screen.getByTestId('run-cancel'))
    expect(cancel).toHaveBeenCalledOnce()
    // The stream is closed by the cancel, so the window shows the end itself.
    expect(screen.getByTestId('run-status').getAttribute('data-outcome')).toBe('aborted')
  })

  it('offers the real run after a good check, with one click and a question, and not after a failed one', async () => {
    const { start, emit } = setup()
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    render(<RunView />)
    await vi.waitFor(() =>
      expect(screen.getByTestId('run-playbook').textContent).toContain('events.yml'),
    )
    await userEvent.click(screen.getByTestId('run-start'))
    emit({ type: 'finished', exitCode: 0, aborted: false, timedOut: false, durationMs: 100 })
    await userEvent.click(await screen.findByTestId('run-for-real'))
    expect(start).toHaveBeenCalledTimes(2)
    expect(start.mock.calls[1]![0]).toMatchObject({ playbook: 'playbooks/events.yml', mode: 'run' })

    emit({ type: 'finished', exitCode: 2, aborted: false, timedOut: false, durationMs: 100 })
    await vi.waitFor(() =>
      expect(screen.getByTestId('run-status').getAttribute('data-outcome')).toBe('failed'),
    )
    expect(screen.queryByTestId('run-for-real')).toBeNull()
  })

  it('says when the run could not start, and goes back to the form for a new run', async () => {
    const { emit } = setup()
    render(<RunView />)
    await vi.waitFor(() =>
      expect(screen.getByTestId('run-playbook').textContent).toContain('events.yml'),
    )
    await userEvent.click(screen.getByTestId('run-start'))
    emit({ type: 'error', reason: 'ansible-not-found', message: 'x' })
    expect((await screen.findByTestId('run-error')).textContent).toMatch(
      /ansible-playbook wurde nicht gefunden/,
    )
    await userEvent.click(screen.getByTestId('run-new'))
    expect(screen.getByTestId('run-form')).toBeTruthy()
  })
})

describe('protected servers', () => {
  const prod = {
    name: 'prod',
    groups: ['prod'],
    color: 'red' as const,
    protection: 'high' as const,
  }
  const model = {
    groups: {
      all: { name: 'all', children: ['dev', 'prod'], hosts: [], vars: {} },
      dev: { name: 'dev', children: [], hosts: ['dev-1'], vars: {} },
      prod: { name: 'prod', children: [], hosts: ['prod-1'], vars: {} },
    },
    hosts: {
      'dev-1': { name: 'dev-1', groups: ['dev'], vars: {} },
      'prod-1': { name: 'prod-1', groups: ['prod'], vars: {} },
    },
    roots: ['dev', 'prod'],
  }

  function setupProtected(hosts: string[]) {
    const mocks = setup()
    useProjectStore.setState({
      project: {
        path: '/p',
        name: 'p',
        config: { status: 'ok', config: { version: 1, vaultIds: [], environments: [prod] } },
      } as never,
    })
    vi.spyOn(window.playwerk.inventory, 'load').mockResolvedValue({
      ok: true,
      value: { status: 'ok', source: 'inventory/hosts.yml', model },
    })
    const listHosts = vi
      .spyOn(window.playwerk.run, 'listHosts')
      .mockResolvedValue({ ok: true, value: { status: 'ok', hosts } })
    let fingerprint = 'one'
    vi.spyOn(window.playwerk.run, 'fingerprint').mockImplementation(() =>
      Promise.resolve({ ok: true, value: { value: fingerprint, incomplete: false } }),
    )
    return { ...mocks, listHosts, changeFiles: () => (fingerprint = 'two') }
  }

  async function chooseRealRun() {
    render(<RunView />)
    await vi.waitFor(() =>
      expect(screen.getByTestId('run-playbook').textContent).toContain('events.yml'),
    )
    await vi.waitFor(() => expect(screen.getByTestId('run-limit').textContent).toContain('prod'))
    await userEvent.click(screen.getByTestId('run-mode-run'))
  }

  it('stands between the user and a real run on a protected host, and needs the environment typed', async () => {
    const { start } = setupProtected(['prod-1'])
    await chooseRealRun()
    await userEvent.selectOptions(screen.getByTestId('run-limit'), 'prod')
    await userEvent.click(screen.getByTestId('run-start'))

    expect(await screen.findByTestId('protected-dialog')).toBeTruthy()
    expect(start).not.toHaveBeenCalled()
    expect(screen.getByTestId('protected-group').getAttribute('data-environment')).toBe('prod')
    expect(screen.getByTestId('protected-hosts').textContent).toContain('prod-1')
    expect(screen.getByTestId('protected-no-check')).toBeTruthy()

    // A wrong word does nothing; the right one starts the run.
    const confirm = screen.getByTestId('protected-confirm') as HTMLButtonElement
    expect(confirm.disabled).toBe(true)
    await userEvent.type(screen.getByTestId('protected-type-prod'), 'Prod')
    expect(confirm.disabled).toBe(true)
    await userEvent.clear(screen.getByTestId('protected-type-prod'))
    await userEvent.type(screen.getByTestId('protected-type-prod'), 'prod')
    await userEvent.click(confirm)
    expect(start).toHaveBeenCalledOnce()
    expect(start.mock.calls[0]![0]).toMatchObject({ mode: 'run', limit: 'prod' })
  })

  it('asks the usual question only, for a run on hosts that are not protected', async () => {
    const { start } = setupProtected(['dev-1'])
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    await chooseRealRun()
    await userEvent.selectOptions(screen.getByTestId('run-limit'), 'dev')
    await userEvent.click(screen.getByTestId('run-start'))
    await vi.waitFor(() => expect(start).toHaveBeenCalledOnce())
    expect(screen.queryByTestId('protected-dialog')).toBeNull()
  })

  it('does not trust an empty answer of --list-hosts: the inventory’s hosts for the limit still count', async () => {
    const { listHosts } = setupProtected([])
    await chooseRealRun()
    await userEvent.selectOptions(screen.getByTestId('run-limit'), 'prod')
    await userEvent.click(screen.getByTestId('run-start'))
    expect(await screen.findByTestId('protected-dialog')).toBeTruthy()
    expect(listHosts).toHaveBeenCalled()
    expect(screen.getByTestId('protected-hosts').textContent).toContain('prod-1')
  })

  it('shows what the last check of the same run found, and says when the files changed since', async () => {
    const { emit, changeFiles } = setupProtected(['prod-1'])
    await chooseRealRun()
    await userEvent.click(screen.getByTestId('run-mode-check'))
    await userEvent.selectOptions(screen.getByTestId('run-limit'), 'prod')
    await userEvent.click(screen.getByTestId('run-start'))
    emit(ansible({ type: 'play-start', play: 'P' }))
    emit(ansible({ type: 'task-start', taskId: 't1', task: 'Write config', isHandler: false }))
    emit(
      ansible({
        type: 'host-result',
        taskId: 't1',
        task: 'Write config',
        host: 'prod-1',
        status: 'changed',
        ignored: false,
        result: {},
      }),
    )
    emit({ type: 'finished', exitCode: 0, aborted: false, timedOut: false, durationMs: 10 })

    await vi.waitFor(() => expect(useRunStore.getState().lastCheck).toBeDefined())
    await userEvent.click(await screen.findByTestId('run-for-real'))
    expect((await screen.findByTestId('protected-changes')).textContent).toContain(
      'prod-1: Write config',
    )
    expect(screen.queryByTestId('protected-stale')).toBeNull()
    await userEvent.click(screen.getByTestId('protected-cancel'))

    // A file changes: the check no longer applies.
    changeFiles()
    await userEvent.click(screen.getByTestId('run-for-real'))
    expect(await screen.findByTestId('protected-stale')).toBeTruthy()
  })

  it('cancelling the dialog starts nothing', async () => {
    const { start } = setupProtected(['prod-1'])
    await chooseRealRun()
    await userEvent.selectOptions(screen.getByTestId('run-limit'), 'prod')
    await userEvent.click(screen.getByTestId('run-start'))
    await userEvent.click(await screen.findByTestId('protected-cancel'))
    expect(screen.queryByTestId('protected-dialog')).toBeNull()
    expect(start).not.toHaveBeenCalled()
  })
})
