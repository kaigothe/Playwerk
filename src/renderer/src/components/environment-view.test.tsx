import { describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { EnvironmentReport } from '@shared/bridge/environment'
import { useEnvironment } from '@renderer/hooks/use-environment'
import { EnvironmentView } from './environment-view'

function Harness({
  onInstall = () => undefined,
  onRepair = () => undefined,
}: {
  onInstall?: () => void
  onRepair?: () => void
}) {
  const { state, recheck } = useEnvironment()
  return (
    <EnvironmentView state={state} recheck={recheck} onInstall={onInstall} onRepair={onRepair} />
  )
}

function mockReport(report: EnvironmentReport) {
  return vi
    .spyOn(window.playwerk.environment, 'detect')
    .mockResolvedValue({ ok: true, value: report })
}

describe('EnvironmentView', () => {
  it('lists found tools with version and path, and names what is missing', async () => {
    mockReport({
      controller: 'local',
      minAnsibleCore: '2.17',
      ready: false,
      tools: [
        { name: 'ansible', state: 'ok', path: '/opt/homebrew/bin/ansible', version: '2.18.1' },
        { name: 'ansible-lint', state: 'missing' },
        { name: 'git', state: 'outdated', path: '/usr/bin/git', version: '1.0' },
      ],
    })
    render(<Harness />)

    const ansible = await screen.findByTestId('tool-ansible')
    expect(within(ansible).getByText('2.18.1')).toBeVisible()
    expect(within(ansible).getByText('/opt/homebrew/bin/ansible')).toBeVisible()

    const lint = screen.getByTestId('tool-ansible-lint')
    expect(within(lint).getByText(/Nicht gefunden\./)).toBeVisible()
    expect(within(lint).getByText(/brew install ansible-lint/)).toBeVisible()

    expect(screen.getByTestId('environment-summary')).toHaveTextContent(
      'Es fehlt etwas. Playwerk braucht ansible-core ab Version 2.17.',
    )
  })

  it('offers the installation while required tools are missing, and only then', async () => {
    mockReport({
      controller: 'local',
      minAnsibleCore: '2.17',
      ready: false,
      tools: [{ name: 'ansible-playbook', state: 'missing' }],
    })
    const onInstall = vi.fn()
    const user = userEvent.setup()
    const { unmount } = render(<Harness onInstall={onInstall} />)
    await user.click(await screen.findByTestId('open-install'))
    expect(onInstall).toHaveBeenCalledOnce()
    unmount()

    mockReport({ controller: 'local', minAnsibleCore: '2.17', ready: true, tools: [] })
    render(<Harness />)
    await screen.findByTestId('environment-summary')
    expect(screen.queryByTestId('open-install')).not.toBeInTheDocument()
  })

  it('shows a loading animation while it looks for the tools', async () => {
    mockReport({ controller: 'local', minAnsibleCore: '2.17', ready: true, tools: [] })
    render(<Harness />)
    expect(screen.getByTestId('environment-busy')).toHaveTextContent('Werkzeuge werden gesucht')
    await screen.findByTestId('environment-summary')
    expect(screen.queryByTestId('environment-busy')).not.toBeInTheDocument()
  })

  it('says so when everything is found', async () => {
    mockReport({
      controller: 'local',
      minAnsibleCore: '2.17',
      ready: true,
      tools: [{ name: 'ansible', state: 'ok', path: '/usr/bin/ansible', version: '2.18.1' }],
    })
    render(<Harness />)
    expect(await screen.findByTestId('environment-summary')).toHaveTextContent('Alles gefunden')
  })

  it('shows a message when the check fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    vi.spyOn(window.playwerk.environment, 'detect').mockResolvedValue({
      ok: false,
      error: { code: 'internal', message: 'boom' },
    })
    render(<Harness />)
    expect(await screen.findByText(/konnte nicht geprüft werden/)).toBeVisible()
  })

  it('checks again on request', async () => {
    const detect = mockReport({
      controller: 'local',
      minAnsibleCore: '2.17',
      ready: false,
      tools: [],
    })
    const user = userEvent.setup()
    render(<Harness />)
    await screen.findByTestId('environment-summary')
    expect(detect).toHaveBeenCalledTimes(1)

    await user.click(screen.getByRole('button', { name: /Erneut prüfen/ }))
    await screen.findByTestId('environment-summary')
    expect(detect).toHaveBeenCalledTimes(2)
  })

  it('offers a repair, with the reason, for a tool that is there but broken', async () => {
    mockReport({
      controller: 'local',
      minAnsibleCore: '2.17',
      ready: true,
      tools: [
        { name: 'ansible', state: 'ok', path: '/usr/bin/ansible', version: '2.18.1' },
        {
          name: 'ansible-lint',
          state: 'broken',
          path: '/opt/homebrew/bin/ansible-lint',
          origin: 'homebrew',
          detail: 'exit code 1: ImportError: no module named x',
        },
      ],
    })
    const onRepair = vi.fn()
    const user = userEvent.setup()
    render(<Harness onRepair={onRepair} />)

    expect(await screen.findByTestId('detail-ansible-lint')).toHaveTextContent(
      'exit code 1: ImportError: no module named x',
    )
    // Nothing is missing, so no installation is offered.
    expect(screen.queryByTestId('open-install')).not.toBeInTheDocument()
    await user.click(screen.getByTestId('open-repair'))
    expect(onRepair).toHaveBeenCalledOnce()
  })

  it('offers no repair when nothing is broken', async () => {
    mockReport({
      controller: 'local',
      minAnsibleCore: '2.17',
      ready: false,
      tools: [{ name: 'ansible', state: 'missing' }],
    })
    render(<Harness />)
    await screen.findByTestId('open-install')
    expect(screen.queryByTestId('open-repair')).not.toBeInTheDocument()
  })
})
