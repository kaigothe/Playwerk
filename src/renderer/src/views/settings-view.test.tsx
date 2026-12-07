import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18n from '@renderer/i18n'
import { EnvironmentProvider } from '@renderer/components/environment-context'
import { useSettingsStore } from '@renderer/stores/settings-store'
import { useThemeStore } from '@renderer/stores/theme-store'
import { SettingsView } from './settings-view'

function renderView() {
  return render(
    <EnvironmentProvider>
      <SettingsView />
    </EnvironmentProvider>,
  )
}

describe('SettingsView', () => {
  beforeEach(async () => {
    useThemeStore.setState({ theme: 'dark' })
    useSettingsStore.setState({
      settings: {
        theme: 'dark',
        language: 'de',
        trimTrailingWhitespace: true,
        renderDocBlocks: true,
        autoSave: 'off',
        autoSaveDelayMs: 1000,
        runInTray: true,
        autostart: false,
        monitorAlerts: true,
        recordingRetentionDays: 90,
        runHistoryDays: 90,
        monitorLimits: {
          disk: { enabled: true, percent: 90 },
          mem: { enabled: true, percent: 90 },
          cpu: { enabled: true, percent: 90 },
        },
      },
      error: undefined,
    })
    await i18n.changeLanguage('de')
  })

  it('changes and saves the theme', async () => {
    const update = vi.spyOn(window.playwerk.settings, 'update')
    renderView()
    await userEvent.setup().click(screen.getByRole('radio', { name: 'Hell' }))
    expect(useThemeStore.getState().theme).toBe('light')
    expect(update).toHaveBeenCalledWith({ theme: 'light' })
  })

  it('changes the language at once and saves it', async () => {
    const update = vi.spyOn(window.playwerk.settings, 'update')
    renderView()
    await userEvent.setup().click(screen.getByRole('radio', { name: 'English' }))
    expect(update).toHaveBeenCalledWith({ language: 'en' })
    expect(await screen.findByRole('heading', { name: 'Settings' })).toBeVisible()
  })

  it('saves a folder with Ansible and checks the environment again', async () => {
    const update = vi.spyOn(window.playwerk.settings, 'update').mockResolvedValue({
      ok: true,
      value: {
        theme: 'dark',
        language: 'de',
        trimTrailingWhitespace: true,
        renderDocBlocks: true,
        autoSave: 'off',
        autoSaveDelayMs: 1000,
        runInTray: true,
        autostart: false,
        monitorAlerts: true,
        recordingRetentionDays: 90,
        runHistoryDays: 90,
        monitorLimits: {
          disk: { enabled: true, percent: 90 },
          mem: { enabled: true, percent: 90 },
          cpu: { enabled: true, percent: 90 },
        },
        ansibleBinDir: '/opt/venv/bin',
      },
    })
    const detect = vi.spyOn(window.playwerk.environment, 'detect')
    const user = userEvent.setup()
    renderView()
    await screen.findByTestId('environment-summary')
    const callsBefore = detect.mock.calls.length

    await user.type(screen.getByLabelText('Ordner mit Ansible'), '/opt/venv/bin')
    await user.click(screen.getByRole('button', { name: 'Speichern' }))

    expect(update).toHaveBeenCalledWith({ ansibleBinDir: '/opt/venv/bin' })
    await vi.waitFor(() => expect(detect.mock.calls.length).toBeGreaterThan(callsBefore))
    expect(screen.getByRole('button', { name: 'Zurücksetzen' })).toBeVisible()
  })

  it('removes the folder again with an empty field', async () => {
    useSettingsStore.setState({
      settings: {
        theme: 'dark',
        language: 'de',
        trimTrailingWhitespace: true,
        renderDocBlocks: true,
        autoSave: 'off',
        autoSaveDelayMs: 1000,
        runInTray: true,
        autostart: false,
        monitorAlerts: true,
        recordingRetentionDays: 90,
        runHistoryDays: 90,
        monitorLimits: {
          disk: { enabled: true, percent: 90 },
          mem: { enabled: true, percent: 90 },
          cpu: { enabled: true, percent: 90 },
        },
        ansibleBinDir: '/opt/venv/bin',
      },
    })
    const update = vi.spyOn(window.playwerk.settings, 'update')
    renderView()
    await userEvent.setup().click(screen.getByRole('button', { name: 'Zurücksetzen' }))
    expect(update).toHaveBeenCalledWith({ ansibleBinDir: null })
  })

  it('shows why a folder was refused, and keeps what the user typed', async () => {
    vi.spyOn(window.playwerk.settings, 'update').mockResolvedValue({
      ok: false,
      error: { code: 'not-found', message: 'The folder does not exist.' },
    })
    const user = userEvent.setup()
    renderView()
    await user.type(screen.getByLabelText('Ordner mit Ansible'), '/nope')
    await user.click(screen.getByRole('button', { name: 'Speichern' }))
    expect(await screen.findByTestId('settings-error')).toHaveTextContent('Nicht gefunden.')
    expect(screen.getByLabelText('Ordner mit Ansible')).toHaveValue('/nope')
  })

  it('includes the environment view', async () => {
    renderView()
    expect(await screen.findByRole('heading', { name: 'Umgebung' })).toBeVisible()
  })

  it('sets the limit of an alert and switches one off, keeping the others', async () => {
    const update = vi.spyOn(window.playwerk.settings, 'update')
    renderView()
    const user = userEvent.setup()
    const percent = screen.getByTestId('limit-disk-percent')
    fireEvent.change(percent, { target: { value: '85' } })
    expect(update).toHaveBeenLastCalledWith({
      monitorLimits: {
        disk: { enabled: true, percent: 85 },
        mem: { enabled: true, percent: 90 },
        cpu: { enabled: true, percent: 90 },
      },
    })
    await user.click(screen.getByTestId('limit-cpu-on'))
    expect(update).toHaveBeenLastCalledWith({
      monitorLimits: {
        disk: { enabled: true, percent: 90 },
        mem: { enabled: true, percent: 90 },
        cpu: { enabled: false, percent: 90 },
      },
    })
  })

  it('does not take a limit outside 50 to 100', async () => {
    const update = vi.spyOn(window.playwerk.settings, 'update')
    renderView()
    const percent = screen.getByTestId('limit-mem-percent')
    fireEvent.change(percent, { target: { value: '10' } })
    expect(update).not.toHaveBeenCalled()
  })

  it('leaves the limits alone while the alerts as a whole are off', () => {
    useSettingsStore.setState({
      settings: { ...useSettingsStore.getState().settings!, monitorAlerts: false },
    })
    renderView()
    expect(screen.getByTestId('limit-disk-on').closest('fieldset')).toBeDisabled()
  })
})
