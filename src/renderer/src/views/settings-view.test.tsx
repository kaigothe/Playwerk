import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18n from '@renderer/i18n'
import { EnvironmentProvider } from '@renderer/components/environment-context'
import { useAiStore } from '@renderer/stores/ai-store'
import { useSettingsStore } from '@renderer/stores/settings-store'
import { useThemeStore } from '@renderer/stores/theme-store'
import { SettingsView } from './settings-view'

/** Shows the view with the given category open (the first one, general, is open at the start). */
function renderView(category = 'general') {
  const result = render(
    <EnvironmentProvider>
      <SettingsView />
    </EnvironmentProvider>,
  )
  if (category !== 'general') fireEvent.click(screen.getByTestId(`settings-category-${category}`))
  return result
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
        autoSaveWhenNoErrors: false,
        runInTray: true,
        autostart: false,
        monitorAlerts: true,
        recordingRetentionDays: 90,
        runHistoryDays: 90,
        aiSearch: true,
        gitAutoFetch: true,
        learnMode: false,
        explorerWidth: 248,
        builderPaletteWidth: 256,
        builderPropertiesWidth: 288,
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
        autoSaveWhenNoErrors: false,
        runInTray: true,
        autostart: false,
        monitorAlerts: true,
        recordingRetentionDays: 90,
        runHistoryDays: 90,
        aiSearch: true,
        gitAutoFetch: true,
        learnMode: false,
        explorerWidth: 248,
        builderPaletteWidth: 256,
        builderPropertiesWidth: 288,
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
    renderView('ansible')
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
        autoSaveWhenNoErrors: false,
        runInTray: true,
        autostart: false,
        monitorAlerts: true,
        recordingRetentionDays: 90,
        runHistoryDays: 90,
        aiSearch: true,
        gitAutoFetch: true,
        learnMode: false,
        explorerWidth: 248,
        builderPaletteWidth: 256,
        builderPropertiesWidth: 288,
        monitorLimits: {
          disk: { enabled: true, percent: 90 },
          mem: { enabled: true, percent: 90 },
          cpu: { enabled: true, percent: 90 },
        },
        ansibleBinDir: '/opt/venv/bin',
      },
    })
    const update = vi.spyOn(window.playwerk.settings, 'update')
    renderView('ansible')
    await userEvent.setup().click(screen.getByRole('button', { name: 'Zurücksetzen' }))
    expect(update).toHaveBeenCalledWith({ ansibleBinDir: null })
  })

  it('shows why a folder was refused, and keeps what the user typed', async () => {
    vi.spyOn(window.playwerk.settings, 'update').mockResolvedValue({
      ok: false,
      error: { code: 'not-found', message: 'The folder does not exist.' },
    })
    const user = userEvent.setup()
    renderView('ansible')
    await user.type(screen.getByLabelText('Ordner mit Ansible'), '/nope')
    await user.click(screen.getByRole('button', { name: 'Speichern' }))
    expect(await screen.findByTestId('settings-error')).toHaveTextContent('Nicht gefunden.')
    expect(screen.getByLabelText('Ordner mit Ansible')).toHaveValue('/nope')
  })

  it('includes the environment view', async () => {
    renderView('ansible')
    expect(await screen.findByRole('heading', { name: 'Umgebung' })).toBeVisible()
  })

  it('sets the limit of an alert and switches one off, keeping the others', async () => {
    const update = vi.spyOn(window.playwerk.settings, 'update')
    renderView('monitor')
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
    renderView('monitor')
    const percent = screen.getByTestId('limit-mem-percent')
    fireEvent.change(percent, { target: { value: '10' } })
    expect(update).not.toHaveBeenCalled()
  })

  it('leaves the limits alone while the alerts as a whole are off', () => {
    useSettingsStore.setState({
      settings: { ...useSettingsStore.getState().settings!, monitorAlerts: false },
    })
    renderView('monitor')
    expect(screen.getByTestId('limit-disk-on').closest('fieldset')).toBeDisabled()
  })

  it('switches the AI search off and on', async () => {
    const update = vi.spyOn(window.playwerk.settings, 'update')
    renderView('ai')
    await userEvent.setup().click(screen.getByTestId('settings-ai-search'))
    expect(update).toHaveBeenCalledWith({ aiSearch: false })
  })

  it('shows where the model is kept, tests it and deletes it after a question', async () => {
    useAiStore.setState({
      model: { state: 'ready', doneBytes: 100, totalBytes: 100, dir: '/data/ai-models/x' },
    })
    const test = vi
      .spyOn(window.playwerk.ai, 'selfTest')
      .mockResolvedValue({ ok: true, value: { status: 'ok', dimension: 384, ms: 12, pid: 1 } })
    const remove = vi.spyOn(window.playwerk.ai, 'removeModel')
    const user = userEvent.setup()
    renderView('ai')
    expect(screen.getByTestId('ai-location').textContent).toContain('/data/ai-models/x')
    await user.click(screen.getByTestId('ai-test'))
    expect(test).toHaveBeenCalled()
    expect((await screen.findByTestId('ai-test-result')).textContent).toContain('384')
    vi.spyOn(window, 'confirm').mockReturnValue(false)
    await user.click(screen.getByTestId('ai-delete'))
    expect(remove).not.toHaveBeenCalled()
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    await user.click(screen.getByTestId('ai-delete'))
    expect(remove).toHaveBeenCalled()
  })

  it('cannot delete or test a model that is not there', () => {
    useAiStore.setState({
      model: { state: 'absent', doneBytes: 0, totalBytes: 100, dir: '/data/ai-models/x' },
    })
    renderView('ai')
    expect(screen.getByTestId('ai-delete')).toBeDisabled()
    expect(screen.getByTestId('ai-test')).toBeDisabled()
  })
})
