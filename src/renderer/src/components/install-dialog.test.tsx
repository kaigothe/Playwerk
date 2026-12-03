import { describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { InstallEvent, InstallPlan } from '@shared/bridge/install'
import type { StreamHandlers } from '@shared/ipc/contract'
import { InstallDialog } from './install-dialog'

const brewPlan: InstallPlan = {
  method: 'homebrew',
  needsAdmin: false,
  steps: [{ command: 'brew install ansible ansible-lint', privileged: false }],
}
const adminPlan: InstallPlan = {
  method: 'venv-with-prerequisites',
  needsAdmin: true,
  steps: [
    {
      command:
        'pkexec env DEBIAN_FRONTEND=noninteractive apt-get install -y python3 python3-venv python3-pip',
      privileged: true,
    },
    { command: 'python3 -m venv /data/ansible-venv', privileged: false },
  ],
}

/** Replaces the IPC calls; `emit` feeds events into the running installation. */
function setup(plan: InstallPlan) {
  vi.spyOn(window.playwerk.environment, 'planInstall').mockResolvedValue({ ok: true, value: plan })
  let handlers: StreamHandlers<InstallEvent> | undefined
  const cancel = vi.fn()
  const install = vi
    .spyOn(window.playwerk.environment, 'install')
    .mockImplementation((_input, given) => {
      handlers = given
      return cancel
    })
  const emit = (event: InstallEvent) => handlers?.onData(event)
  return { install, cancel, emit }
}

function renderDialog(onOpenChange = vi.fn(), mode: 'install' | 'repair' = 'install') {
  render(<InstallDialog open mode={mode} onOpenChange={onOpenChange} />)
  return onOpenChange
}

describe('InstallDialog', () => {
  it('shows the exact command before anything is installed', async () => {
    const { install } = setup(brewPlan)
    renderDialog()
    expect(await screen.findByTestId('install-command')).toHaveTextContent(
      'brew install ansible ansible-lint',
    )
    expect(screen.getByText(/Dafür ist kein Passwort nötig/)).toBeVisible()
    expect(install).not.toHaveBeenCalled()
  })

  it('says that the system asks for the password when a step needs administrator rights', async () => {
    setup(adminPlan)
    renderDialog()
    expect(
      await screen.findByText(/fragt dein System nach dem Administrator-Passwort/),
    ).toBeVisible()
    expect(screen.getByText(/vom System, nicht von Playwerk/)).toBeVisible()
  })

  it('"Später" closes without installing', async () => {
    const { install } = setup(brewPlan)
    const onOpenChange = renderDialog()
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Später' }))
    expect(onOpenChange).toHaveBeenCalledWith(false)
    expect(install).not.toHaveBeenCalled()
  })

  it('installs with the offered method and follows progress and output', async () => {
    const { install, emit } = setup(brewPlan)
    renderDialog()
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Installieren' }))
    expect(install).toHaveBeenCalledWith({ method: 'homebrew' }, expect.any(Object))

    emit({ type: 'step', index: 0, total: 1, command: 'brew install ansible', privileged: false })
    emit({ type: 'log', stream: 'stdout', line: '==> Downloading ansible' })
    emit({ type: 'log', stream: 'stderr', line: 'a warning' })

    expect(await screen.findByText('Schritt 1 von 1')).toBeVisible()
    const log = screen.getByRole('log', { name: 'Ausgabe der Installation' })
    expect(within(log).getByText('==> Downloading ansible')).toBeVisible()
    expect(within(log).getByText('a warning')).toBeVisible()
  })

  it('shows a loading animation while planning, installing and verifying, and not otherwise', async () => {
    const { emit } = setup(brewPlan)
    renderDialog()
    // Planning: the plan has not arrived yet.
    expect(screen.getByTestId('install-busy')).toHaveTextContent('prüft')
    await screen.findByRole('button', { name: 'Installieren' })
    expect(screen.queryByTestId('install-busy')).not.toBeInTheDocument()

    await userEvent.setup().click(screen.getByRole('button', { name: 'Installieren' }))
    expect(screen.getByTestId('install-busy')).toHaveTextContent('startet')

    emit({ type: 'step', index: 0, total: 1, command: 'brew install ansible', privileged: false })
    expect(await screen.findByTestId('install-busy')).toHaveTextContent('Schritt 1 von 1')

    emit({ type: 'verifying' })
    expect(await screen.findByTestId('install-busy')).toHaveTextContent(
      'Prüfe, ob alles funktioniert',
    )
    // The last command is no longer shown as running.
    expect(screen.queryByTestId('install-command')).not.toBeInTheDocument()

    emit({ type: 'done', outcome: 'success' })
    await screen.findByTestId('install-outcome')
    expect(screen.queryByTestId('install-busy')).not.toBeInTheDocument()
  })

  it('cannot be closed while installing, but can be cancelled', async () => {
    const { cancel, emit } = setup(brewPlan)
    const onOpenChange = renderDialog()
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Installieren' }))
    emit({ type: 'step', index: 0, total: 1, command: 'brew install ansible', privileged: false })
    await screen.findByText('Schritt 1 von 1')

    await user.keyboard('{Escape}')
    expect(onOpenChange).not.toHaveBeenCalled()

    await user.click(screen.getByRole('button', { name: 'Abbrechen' }))
    expect(cancel).toHaveBeenCalledOnce()
  })

  it('tells the user to enter the password in the system dialog during a privileged step', async () => {
    const { emit } = setup(adminPlan)
    renderDialog()
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Installieren' }))
    emit({ type: 'step', index: 0, total: 2, command: 'pkexec …', privileged: true })
    expect(await screen.findByTestId('install-admin-hint')).toHaveTextContent(
      'Das System fragt gerade nach deinem Passwort',
    )
    emit({ type: 'step', index: 1, total: 2, command: 'python3 -m venv x', privileged: false })
    await screen.findByText('Schritt 2 von 2')
    expect(screen.queryByTestId('install-admin-hint')).not.toBeInTheDocument()
  })

  it('reports success with a "Fertig" button', async () => {
    const { emit } = setup(brewPlan)
    const onOpenChange = renderDialog()
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Installieren' }))
    emit({ type: 'done', outcome: 'success' })
    expect(await screen.findByTestId('install-outcome')).toHaveTextContent(
      'Ansible ist installiert und bereit.',
    )
    await user.click(screen.getByRole('button', { name: 'Fertig' }))
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it.each([
    ['failed', /fehlgeschlagen/],
    ['cancelled', /abgebrochen/],
    ['admin-denied', /Passwort wurde nicht eingegeben/],
    ['verification-failed', /noch nicht nutzbar/],
  ] as const)('explains the outcome %s and offers another try', async (outcome, text) => {
    const { emit } = setup(brewPlan)
    renderDialog()
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Installieren' }))
    emit({ type: 'log', stream: 'stderr', line: 'boom' })
    emit({ type: 'done', outcome })

    expect(await screen.findByTestId('install-outcome')).toHaveTextContent(text)
    expect(screen.getByRole('button', { name: 'Nochmal versuchen' })).toBeVisible()
    expect(within(screen.getByRole('log')).getByText('boom')).toBeVisible()
  })

  it('plans again when the user tries again', async () => {
    const { emit } = setup(brewPlan)
    renderDialog()
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Installieren' }))
    emit({ type: 'done', outcome: 'failed' })
    await user.click(await screen.findByRole('button', { name: 'Nochmal versuchen' }))
    expect(await screen.findByRole('button', { name: 'Installieren' })).toBeVisible()
    expect(window.playwerk.environment.planInstall).toHaveBeenCalledTimes(2)
  })

  it('shows a command to copy and no install button when only a manual way is left', async () => {
    setup({
      method: 'manual',
      reason: 'install-python',
      command: 'sudo apt install python3 python3-venv python3-pip',
    })
    renderDialog()
    expect(await screen.findByTestId('install-command')).toHaveTextContent(
      'sudo apt install python3',
    )
    expect(screen.queryByRole('button', { name: 'Installieren' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Schließen' })).toBeVisible()
  })

  it('shows a message when the plan cannot be read', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    vi.spyOn(window.playwerk.environment, 'planInstall').mockResolvedValue({
      ok: false,
      error: { code: 'internal', message: 'boom' },
    })
    renderDialog()
    expect(await screen.findByText(/nicht vorbereitet werden/)).toBeVisible()
    // The technical reason is shown, so a failure can be reported and understood.
    expect(screen.getByTestId('install-error-detail')).toHaveTextContent('internal: boom')
  })

  it('shows an error when the installation stream itself fails', async () => {
    setup(brewPlan)
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    vi.spyOn(window.playwerk.environment, 'install').mockImplementation((_input, handlers) => {
      queueMicrotask(() => handlers.onError?.({ code: 'unavailable', message: 'busy' }))
      return () => undefined
    })
    renderDialog()
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Installieren' }))
    expect(await screen.findByTestId('install-outcome')).toHaveTextContent(/fehlgeschlagen/)
  })

  describe('repair mode', () => {
    const repairPlan: InstallPlan = {
      method: 'repair-homebrew',
      needsAdmin: false,
      steps: [{ command: 'brew reinstall ansible-lint', privileged: false }],
    }

    it('asks for a repair plan, and says repair in title and text', async () => {
      setup(repairPlan)
      renderDialog(vi.fn(), 'repair')
      expect(await screen.findByRole('button', { name: 'Installieren' })).toBeVisible()
      expect(window.playwerk.environment.planInstall).toHaveBeenCalledWith({ repair: true })
      expect(screen.getByText('Ansible reparieren')).toBeVisible()
      expect(
        screen.getByText(/repariert die defekten oder veralteten Homebrew-Pakete/),
      ).toBeVisible()
      expect(screen.getByTestId('install-command')).toHaveTextContent('brew reinstall ansible-lint')
    })

    it('starts the repair method it showed', async () => {
      const { install } = setup(repairPlan)
      renderDialog(vi.fn(), 'repair')
      await userEvent.setup().click(await screen.findByRole('button', { name: 'Installieren' }))
      expect(install).toHaveBeenCalledWith({ method: 'repair-homebrew' }, expect.any(Object))
    })

    it('explains when Playwerk cannot repair a tool it did not install', async () => {
      setup({ method: 'manual', reason: 'repair-unsupported' })
      renderDialog(vi.fn(), 'repair')
      expect(await screen.findByText(/nicht von Playwerk oder Homebrew/)).toBeVisible()
      expect(screen.queryByRole('button', { name: 'Installieren' })).not.toBeInTheDocument()
    })
  })

  it('asks for an install plan, not a repair plan, in install mode', async () => {
    setup(brewPlan)
    renderDialog()
    await screen.findByRole('button', { name: 'Installieren' })
    expect(window.playwerk.environment.planInstall).toHaveBeenCalledWith({ repair: false })
  })
})
