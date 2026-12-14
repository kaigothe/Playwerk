import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ProjectInfo } from '@shared/project'
import { App } from './App'
import { useEditorStore } from './stores/editor-store'
import { useNavigationStore } from './stores/navigation-store'
import { useProjectStore } from './stores/project-store'
import { useSettingsStore } from './stores/settings-store'
import { useThemeStore } from './stores/theme-store'

const project: ProjectInfo = {
  path: '/work/demo',
  name: 'demo',
  looksLikeAnsible: true,
  facts: {
    hasAnsibleCfg: true,
    inventories: ['inventory'],
    hasPlaybooksDir: true,
    hasRolesDir: false,
    hasCollectionsRequirements: false,
  },
  config: { status: 'none' },
}

describe('App', () => {
  beforeEach(() => {
    useThemeStore.setState({ theme: 'dark' })
    useNavigationStore.setState({ section: 'project' })
    useProjectStore.setState({ project: null, recent: [], loaded: false, error: undefined })
    useSettingsStore.setState({ settings: undefined, error: undefined })
    useEditorStore.setState({ tabs: [], activeId: undefined, closing: undefined, jump: undefined })
  })

  it('shows the German tagline when no project is open', async () => {
    render(<App />)
    expect(
      await screen.findByText('Was bei jedem Server ankommt – und woher es kommt.'),
    ).toBeVisible()
  })

  it('shows version, project and Ansible version in the status bar', async () => {
    vi.spyOn(window.playwerk.project, 'current').mockResolvedValue({ ok: true, value: project })
    render(<App />)
    expect(await screen.findByText(/Version 0\.0\.0-test · Electron 0\.0\.0-test/)).toBeVisible()
    expect(await screen.findByText('Projekt: demo')).toBeVisible()
    expect(await screen.findByText('ansible-core 2.18.1')).toBeVisible()
  })

  it('shows the Git branch of the project in the status bar, with ahead and behind', async () => {
    vi.spyOn(window.playwerk.project, 'current').mockResolvedValue({ ok: true, value: project })
    vi.spyOn(window.playwerk.git, 'status').mockResolvedValue({
      ok: true,
      value: { isRepo: true, branch: 'feature/x', ahead: 2, behind: 1, files: {}, dirtyDirs: [] },
    })
    render(<App />)
    const git = await screen.findByTestId('status-git')
    expect(git).toHaveTextContent('feature/x')
    expect(git).toHaveTextContent('↑2')
    expect(git).toHaveTextContent('↓1')
  })

  it('shows no Git information, and no error, for a project without Git', async () => {
    vi.spyOn(window.playwerk.project, 'current').mockResolvedValue({ ok: true, value: project })
    render(<App />)
    await screen.findByText('Projekt: demo')
    expect(screen.queryByTestId('status-git')).not.toBeInTheDocument()
    expect(screen.queryByTestId('explorer-error')).not.toBeInTheDocument()
  })

  it('shows the file tree while a project is open, but not without one or in the settings', async () => {
    vi.spyOn(window.playwerk.project, 'current').mockResolvedValue({ ok: true, value: project })
    const user = userEvent.setup()
    render(<App />)
    expect(await screen.findByTestId('explorer')).toBeVisible()

    await user.click(screen.getByRole('button', { name: 'Einstellungen' }))
    expect(screen.queryByTestId('explorer')).not.toBeInTheDocument()
  })

  it('has no file tree without a project', async () => {
    render(<App />)
    await screen.findByText('Kein Projekt geöffnet')
    expect(screen.queryByTestId('explorer')).not.toBeInTheDocument()
  })

  it('watches the project for changes and reads again when told, and stops watching when it closes', async () => {
    vi.spyOn(window.playwerk.project, 'current').mockResolvedValue({ ok: true, value: project })
    const cancel = vi.fn()
    let notify: (() => void) | undefined
    vi.spyOn(window.playwerk.workspace, 'watch').mockImplementation((_input, handlers) => {
      notify = () => handlers.onData({ type: 'changed' })
      return cancel
    })
    const status = vi.spyOn(window.playwerk.git, 'status')
    const { unmount } = render(<App />)
    await screen.findByTestId('explorer')
    await vi.waitFor(() => expect(status).toHaveBeenCalled())
    const before = status.mock.calls.length

    notify?.()
    await vi.waitFor(() => expect(status.mock.calls.length).toBeGreaterThan(before))

    unmount()
    expect(cancel).toHaveBeenCalled()
  })

  it('shows in the status bar where Ansible runs', async () => {
    render(<App />)
    expect(await screen.findByTestId('status-controller')).toHaveTextContent('Controller: lokal')

    vi.spyOn(window.playwerk.environment, 'detect').mockResolvedValue({
      ok: true,
      value: { controller: 'wsl', minAnsibleCore: '2.17', ready: true, tools: [] },
    })
    const { unmount } = render(<App />)
    await vi.waitFor(() =>
      expect(
        screen
          .getAllByTestId('status-controller')
          .some((el) => el.textContent === 'Controller: WSL'),
      ).toBe(true),
    )
    unmount()
  })

  it('says so in the status bar when there is no project', async () => {
    render(<App />)
    expect(await screen.findByText('Kein Projekt geöffnet')).toBeVisible()
  })

  it('switches between dark and light theme and saves the choice', async () => {
    const update = vi.spyOn(window.playwerk.settings, 'update')
    const user = userEvent.setup()
    render(<App />)
    expect(document.documentElement).toHaveClass('dark')

    await user.click(screen.getByRole('button', { name: 'Helles Design verwenden' }))
    expect(document.documentElement).not.toHaveClass('dark')
    expect(update).toHaveBeenCalledWith({ theme: 'light' })

    await user.click(screen.getByRole('button', { name: 'Dunkles Design verwenden' }))
    expect(document.documentElement).toHaveClass('dark')
    expect(update).toHaveBeenLastCalledWith({ theme: 'dark' })
  })

  it('applies the theme and language saved in the settings', async () => {
    vi.spyOn(window.playwerk.settings, 'get').mockResolvedValue({
      ok: true,
      value: {
        theme: 'light',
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
    })
    render(<App />)
    await screen.findByText('Was bei jedem Server ankommt – und woher es kommt.')
    expect(document.documentElement).not.toHaveClass('dark')
  })

  describe('navigation', () => {
    it('lists the v0.1 areas', () => {
      render(<App />)
      const nav = screen.getByRole('navigation', { name: 'Hauptnavigation' })
      // An icon rail: the names are the labels of the buttons.
      for (const name of [
        'Projekt',
        'Editor',
        'Inventar',
        'Variablen',
        'Module',
        'Baukasten',
        'Testen & Ausführen',
        'Vault',
        'Einstellungen',
      ]) {
        expect(within(nav).getByRole('button', { name })).toBeInTheDocument()
      }
      expect(screen.getByRole('button', { name: 'Projekt' })).toHaveAttribute(
        'aria-current',
        'page',
      )
    })

    it('shows the Vault area, with what is missing when no project is open', async () => {
      const user = userEvent.setup()
      render(<App />)
      await user.click(screen.getByRole('button', { name: 'Vault' }))
      const view = screen.getByTestId('vault-view')
      expect(within(view).getByRole('heading', { name: 'Vault' })).toBeInTheDocument()
      expect(
        within(view).getByText('Öffne ein Projekt, um seine Vault-IDs zu sehen.'),
      ).toBeInTheDocument()
    })

    it('shows the Baukasten area, with the way to create a playbook when there is none', async () => {
      const user = userEvent.setup()
      render(<App />)
      await user.click(screen.getByRole('button', { name: 'Baukasten' }))
      expect(await screen.findByTestId('builder-area-empty')).toBeInTheDocument()
      expect(screen.getByTestId('builder-area-create')).toBeInTheDocument()
    })

    it('shows the area that is chosen', async () => {
      const user = userEvent.setup()
      render(<App />)
      await user.click(screen.getByRole('button', { name: 'Editor' }))
      expect(screen.getByRole('heading', { name: 'Editor' })).toBeVisible()
      expect(screen.getByRole('button', { name: 'Editor' })).toHaveAttribute('aria-current', 'page')

      await user.click(screen.getByRole('button', { name: 'Einstellungen' }))
      expect(await screen.findByRole('heading', { name: 'Einstellungen', level: 1 })).toBeVisible()
      expect(screen.getByTestId('settings-search')).toBeVisible()
    })
  })

  describe('dropping a folder', () => {
    const drop = (container: HTMLElement) =>
      fireEvent.drop(container.firstElementChild!.firstElementChild!, {
        dataTransfer: { files: [new File([''], 'demo')], types: ['Files'] },
      })

    it('opens it as the project, from any area', async () => {
      vi.spyOn(window.playwerk.files, 'pathForFile').mockReturnValue('/work/demo')
      const openPath = vi
        .spyOn(window.playwerk.project, 'openPath')
        .mockResolvedValue({ ok: true, value: project })
      const user = userEvent.setup()
      const { container } = render(<App />)
      await user.click(screen.getByRole('button', { name: 'Editor' }))

      drop(container)
      expect(openPath).toHaveBeenCalledWith({ path: '/work/demo' })
      expect(await screen.findByTestId('project-details')).toBeVisible()
    })

    it('does nothing for something without a path (a dragged-in image or text)', async () => {
      vi.spyOn(window.playwerk.files, 'pathForFile').mockReturnValue('')
      const openPath = vi.spyOn(window.playwerk.project, 'openPath')
      const { container } = render(<App />)
      drop(container)
      expect(openPath).not.toHaveBeenCalled()
    })
  })

  describe('editor', () => {
    const dirtyTab = {
      id: 't1',
      path: 'a.yml',
      name: 'a.yml',
      status: 'text' as const,
      mtimeMs: 1,
      bom: false,
      dirty: true,
      external: 'none' as const,
      saving: false,
      vaultId: undefined,
      error: undefined,
    }

    it('looks for changed open files when the project changes on disk', async () => {
      vi.spyOn(window.playwerk.project, 'current').mockResolvedValue({ ok: true, value: project })
      let notify: (() => void) | undefined
      vi.spyOn(window.playwerk.workspace, 'watch').mockImplementation((_input, handlers) => {
        notify = () => handlers.onData({ type: 'changed' })
        return () => undefined
      })
      const checkExternal = vi.fn().mockResolvedValue(undefined)
      useEditorStore.setState({ checkExternal })
      render(<App />)
      await screen.findByTestId('explorer')
      await vi.waitFor(() => expect(notify).toBeDefined())

      notify?.()
      await vi.waitFor(() => expect(checkExternal).toHaveBeenCalled())
    })

    it('closes the open files when another project is opened', async () => {
      vi.spyOn(window.playwerk.project, 'current').mockResolvedValue({ ok: true, value: project })
      const resetAll = vi.fn()
      useEditorStore.setState({ resetAll })
      render(<App />)
      await screen.findByTestId('explorer')
      expect(resetAll).toHaveBeenCalled()
    })

    it('asks before another project replaces files with unsaved changes, and stays if the answer is no', async () => {
      const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
      const openPath = vi.spyOn(window.playwerk.project, 'openPath')
      useEditorStore.setState({ tabs: [dirtyTab] })
      const { useProjectStore } = await import('./stores/project-store')
      await useProjectStore.getState().openPath('/other')
      expect(confirm).toHaveBeenCalledWith(expect.stringContaining('ungespeicherte Änderungen'))
      expect(openPath).not.toHaveBeenCalled()
    })

    it('goes ahead when the answer is yes, and does not ask when nothing is unsaved', async () => {
      const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
      const openPath = vi
        .spyOn(window.playwerk.project, 'openPath')
        .mockResolvedValue({ ok: true, value: project })
      const { useProjectStore } = await import('./stores/project-store')

      useEditorStore.setState({ tabs: [{ ...dirtyTab, dirty: false }] })
      await useProjectStore.getState().openPath('/work/demo')
      expect(confirm).not.toHaveBeenCalled()

      useEditorStore.setState({ tabs: [dirtyTab] })
      await useProjectStore.getState().openPath('/work/demo')
      expect(confirm).toHaveBeenCalledOnce()
      expect(openPath).toHaveBeenCalledTimes(2)
    })

    it('stops the browser from closing the window quietly while a file has unsaved changes', async () => {
      render(<App />)
      const clean = new Event('beforeunload', { cancelable: true })
      window.dispatchEvent(clean)
      expect(clean.defaultPrevented).toBe(false)

      useEditorStore.setState({ tabs: [dirtyTab] })
      await vi.waitFor(() => {
        const event = new Event('beforeunload', { cancelable: true })
        window.dispatchEvent(event)
        expect(event.defaultPrevented).toBe(true)
      })
    })

    it('shows the editor area from the navigation', async () => {
      const user = userEvent.setup()
      render(<App />)
      await user.click(screen.getByRole('button', { name: 'Editor' }))
      expect(await screen.findByText(/Öffne eine Datei im Dateibaum/)).toBeVisible()
    })
  })

  describe('install dialog', () => {
    const info = (promptToInstall: boolean) => ({
      ok: true as const,
      value: {
        version: '0.0.0-test',
        platform: 'darwin',
        promptToInstall,
        versions: { electron: '0', chrome: '0', node: '0' },
      },
    })

    it('opens by itself when required tools are missing', async () => {
      vi.spyOn(window.playwerk.app, 'getInfo').mockResolvedValue(info(true))
      render(<App />)
      expect(await screen.findByTestId('install-dialog')).toBeVisible()
    })

    it('stays closed in automated tests, but can be opened from the environment view', async () => {
      vi.spyOn(window.playwerk.app, 'getInfo').mockResolvedValue(info(false))
      const user = userEvent.setup()
      render(<App />)
      await user.click(screen.getByRole('button', { name: 'Einstellungen' }))
      await user.click(await screen.findByTestId('settings-category-ansible'))
      await user.click(await screen.findByTestId('open-install'))
      expect(await screen.findByTestId('install-dialog')).toBeVisible()
    })

    it('stays closed once the user has dismissed it', async () => {
      vi.spyOn(window.playwerk.app, 'getInfo').mockResolvedValue(info(true))
      const user = userEvent.setup()
      render(<App />)
      await screen.findByTestId('install-dialog')
      await user.keyboard('{Escape}')
      await screen.findByTestId('status-ansible')
      expect(screen.queryByTestId('install-dialog')).not.toBeInTheDocument()
    })
  })
})
