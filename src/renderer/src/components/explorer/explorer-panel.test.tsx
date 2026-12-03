import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { DirectoryListing, FileEntry, GitStatus } from '@shared/workspace'
import { useEditorStore } from '@renderer/stores/editor-store'
import { useExplorerStore } from '@renderer/stores/explorer-store'
import { useNavigationStore } from '@renderer/stores/navigation-store'
import { ExplorerPanel } from './explorer-panel'

const entry = (path: string, kind: FileEntry['kind'] = 'file', isDirectory = false): FileEntry => ({
  path,
  name: path.split('/').pop()!,
  isDirectory,
  isSymlink: false,
  kind: isDirectory && kind === 'file' ? 'directory' : kind,
})

const root: DirectoryListing = {
  dir: '',
  truncated: false,
  entries: [
    entry('inventory', 'directory', true),
    entry('roles', 'directory', true),
    entry('ansible.cfg', 'config'),
    entry('site.yml', 'playbook'),
    entry('notes.txt'),
    entry('debug.log'),
  ],
}
const roles: DirectoryListing = {
  dir: 'roles',
  truncated: false,
  entries: [entry('roles/common', 'role', true)],
}

const git = (overrides: Partial<GitStatus> = {}): GitStatus => ({
  isRepo: true,
  branch: 'main',
  files: {},
  dirtyDirs: [],
  ...overrides,
})

function show(state: Partial<ReturnType<typeof useExplorerStore.getState>> = {}) {
  useExplorerStore.setState({
    listings: { '': root, roles },
    expanded: {},
    git: git(),
    selected: undefined,
    error: undefined,
    ...state,
  })
  return render(<ExplorerPanel />)
}

describe('ExplorerPanel', () => {
  beforeEach(() => {
    useExplorerStore.getState().reset()
  })

  describe('the tree', () => {
    it('shows folders and files with what they are in an Ansible project', () => {
      show()
      const kind = (path: string) => screen.getByTestId(`row-${path}`).getAttribute('data-kind')
      expect(kind('site.yml')).toBe('playbook')
      expect(kind('ansible.cfg')).toBe('config')
      expect(kind('roles')).toBe('directory')
      // The kind is also said in words, for people who cannot see the icon.
      expect(within(screen.getByTestId('row-site.yml')).getByText('Playbook')).toBeInTheDocument()
    })

    it('opens a folder on click, reads it, and shows its entries one level deeper', async () => {
      const list = vi
        .spyOn(window.playwerk.workspace, 'list')
        .mockResolvedValue({ ok: true, value: roles })
      useExplorerStore.setState({ listings: { '': root } })
      render(<ExplorerPanel />)
      await userEvent.setup().click(screen.getByTestId('row-roles'))

      expect(list).toHaveBeenCalledWith({ dir: 'roles' })
      const child = await screen.findByTestId('row-roles/common')
      expect(child).toHaveAttribute('aria-level', '2')
      expect(screen.getByTestId('row-roles')).toHaveAttribute('aria-expanded', 'true')

      await userEvent.setup().click(screen.getByTestId('row-roles'))
      expect(screen.queryByTestId('row-roles/common')).not.toBeInTheDocument()
    })

    it('says when the project is empty and while it is loading', () => {
      useExplorerStore.setState({ listings: { '': { dir: '', entries: [], truncated: false } } })
      const { unmount } = render(<ExplorerPanel />)
      expect(screen.getByText('Dieser Ordner ist leer.')).toBeVisible()
      unmount()

      useExplorerStore.getState().reset()
      render(<ExplorerPanel />)
      expect(screen.getByText('Dateien werden geladen …')).toBeVisible()
    })

    it('says when a folder has more entries than are shown', () => {
      show({ listings: { '': { ...root, truncated: true } } })
      expect(screen.getByText(/nur die ersten 6 Einträge/)).toBeVisible()
    })

    it('marks a link as a link', () => {
      show({
        listings: {
          '': { dir: '', truncated: false, entries: [{ ...entry('link'), isSymlink: true }] },
        },
      })
      expect(within(screen.getByTestId('row-link')).getByText('Verknüpfung')).toBeInTheDocument()
    })
  })

  describe('opening files', () => {
    it('opens a file in the editor when it is clicked, and shows the editor', async () => {
      const openFile = vi.fn().mockResolvedValue(undefined)
      useEditorStore.setState({ openFile })
      useNavigationStore.setState({ section: 'project' })
      show()
      await userEvent.setup().click(screen.getByTestId('row-site.yml'))
      expect(openFile).toHaveBeenCalledWith('site.yml')
      expect(useNavigationStore.getState().section).toBe('editor')
      expect(useExplorerStore.getState().selected).toBe('site.yml')
    })

    it('opens a file with Enter, but a folder only opens in the tree', async () => {
      vi.spyOn(window.playwerk.workspace, 'list').mockResolvedValue({ ok: true, value: roles })
      const openFile = vi.fn().mockResolvedValue(undefined)
      useEditorStore.setState({ openFile })
      show()
      const user = userEvent.setup()
      screen.getByTestId('row-site.yml').focus()
      await user.keyboard('{Enter}')
      expect(openFile).toHaveBeenCalledTimes(1)

      await user.click(screen.getByTestId('row-roles'))
      expect(openFile).toHaveBeenCalledTimes(1)
    })

    it('a renamed file keeps its tab', async () => {
      const renamePath = vi.fn()
      useEditorStore.setState({ renamePath })
      show({ selected: 'site.yml' })
      const user = userEvent.setup()
      await user.click(screen.getByRole('button', { name: 'Umbenennen' }))
      const input = within(screen.getByTestId('name-dialog')).getByLabelText('Name')
      await user.clear(input)
      await user.type(input, 'main.yml{Enter}')
      await waitFor(() => expect(renamePath).toHaveBeenCalledWith('site.yml', 'main.yml'))
    })
  })

  describe('Git state', () => {
    it('shows a letter with a text for each state', () => {
      show({
        git: git({
          files: {
            'site.yml': 'modified',
            'notes.txt': 'untracked',
            'ansible.cfg': 'deleted',
            'debug.log': 'ignored',
          },
        }),
      })
      const badge = (path: string) =>
        within(screen.getByTestId(`row-${path}`)).queryByTestId('git-badge')
      expect(badge('site.yml')).toHaveTextContent('M')
      expect(badge('site.yml')).toHaveAccessibleName('Geändert')
      expect(badge('notes.txt')).toHaveTextContent('U')
      expect(badge('ansible.cfg')).toHaveTextContent('D')
      // Ignored files get no letter, only a dimmer name.
      expect(badge('debug.log')).not.toBeInTheDocument()
      expect(screen.getByTestId('row-debug.log')).toHaveClass('text-muted-foreground')
    })

    it('passes the state of an untracked folder on to what is inside', async () => {
      vi.spyOn(window.playwerk.workspace, 'list').mockResolvedValue({
        ok: true,
        value: { dir: 'roles', truncated: false, entries: [entry('roles/new.yml')] },
      })
      show({ git: git({ files: { 'roles/': 'untracked' } }) })
      await userEvent.setup().click(screen.getByTestId('row-roles'))
      const row = await screen.findByTestId('row-roles/new.yml')
      expect(within(row).getByTestId('git-badge')).toHaveTextContent('U')
    })

    it('puts a dot on folders that have changes below them', () => {
      show({ git: git({ dirtyDirs: ['', 'roles'] }) })
      expect(within(screen.getByTestId('row-roles')).getByTestId('dirty-dot')).toBeInTheDocument()
      expect(
        within(screen.getByTestId('row-inventory')).queryByTestId('dirty-dot'),
      ).not.toBeInTheDocument()
    })

    it('shows nothing of Git in a project without Git, and no error', () => {
      show({ git: { isRepo: false, files: {}, dirtyDirs: [] } })
      expect(screen.queryByTestId('git-badge')).not.toBeInTheDocument()
      expect(screen.queryByTestId('dirty-dot')).not.toBeInTheDocument()
      expect(screen.queryByTestId('explorer-error')).not.toBeInTheDocument()
    })
  })

  describe('actions', () => {
    it('creates a file in the project folder when nothing is selected', async () => {
      const create = vi.spyOn(window.playwerk.workspace, 'create')
      const user = userEvent.setup()
      show()
      await user.click(screen.getByRole('button', { name: 'Neue Datei' }))
      const dialog = screen.getByTestId('name-dialog')
      expect(dialog).toHaveTextContent('Im Projektordner')

      await user.type(within(dialog).getByLabelText('Name'), 'new.yml')
      await user.click(within(dialog).getByRole('button', { name: 'Anlegen' }))
      expect(create).toHaveBeenCalledWith({ path: 'new.yml', kind: 'file' })
      await waitFor(() => expect(screen.queryByTestId('name-dialog')).not.toBeInTheDocument())
    })

    it('creates in the selected folder, and next to a selected file', async () => {
      const create = vi.spyOn(window.playwerk.workspace, 'create')
      const user = userEvent.setup()
      show({ selected: 'roles' })
      await user.click(screen.getByRole('button', { name: 'Neuer Ordner' }))
      await user.type(
        within(screen.getByTestId('name-dialog')).getByLabelText('Name'),
        'web{Enter}',
      )
      expect(create).toHaveBeenCalledWith({ path: 'roles/web', kind: 'directory' })

      create.mockClear()
      useExplorerStore.setState({ selected: 'roles/common' })
      await waitFor(() => expect(screen.queryByTestId('name-dialog')).not.toBeInTheDocument())
      useExplorerStore.setState({
        listings: { '': root, roles: { ...roles, entries: [entry('roles/x.yml')] } },
        selected: 'roles/x.yml',
      })
      await user.click(screen.getByRole('button', { name: 'Neue Datei' }))
      await user.type(
        within(screen.getByTestId('name-dialog')).getByLabelText('Name'),
        'y.yml{Enter}',
      )
      expect(create).toHaveBeenCalledWith({ path: 'roles/y.yml', kind: 'file' })
    })

    it('stays open and explains when the name is already taken', async () => {
      vi.spyOn(window.playwerk.workspace, 'create').mockResolvedValue({
        ok: false,
        error: { code: 'exists', message: 'x' },
      })
      const user = userEvent.setup()
      show()
      await user.click(screen.getByRole('button', { name: 'Neue Datei' }))
      await user.type(
        within(screen.getByTestId('name-dialog')).getByLabelText('Name'),
        'site.yml{Enter}',
      )
      expect(await screen.findByTestId('name-error')).toHaveTextContent(
        'schon eine Datei oder einen Ordner',
      )
      expect(screen.getByTestId('name-dialog')).toBeVisible()
    })

    it('does not create with an empty name', async () => {
      const create = vi.spyOn(window.playwerk.workspace, 'create')
      show()
      await userEvent.setup().click(screen.getByRole('button', { name: 'Neue Datei' }))
      expect(
        within(screen.getByTestId('name-dialog')).getByRole('button', { name: 'Anlegen' }),
      ).toBeDisabled()
      expect(create).not.toHaveBeenCalled()
    })

    it('renames the selected entry, with the old name filled in', async () => {
      const rename = vi.spyOn(window.playwerk.workspace, 'rename')
      const user = userEvent.setup()
      show({ selected: 'site.yml' })
      await user.click(screen.getByRole('button', { name: 'Umbenennen' }))
      const input = within(screen.getByTestId('name-dialog')).getByLabelText('Name')
      expect(input).toHaveValue('site.yml')

      await user.clear(input)
      await user.type(input, 'main.yml{Enter}')
      expect(rename).toHaveBeenCalledWith({ from: 'site.yml', to: 'main.yml' })
      // The selection follows the file.
      await waitFor(() => expect(useExplorerStore.getState().selected).toBe('main.yml'))
    })

    it('renames inside the folder of the entry', async () => {
      const rename = vi.spyOn(window.playwerk.workspace, 'rename')
      const user = userEvent.setup()
      show({ selected: 'roles/common' })
      await user.click(screen.getByRole('button', { name: 'Umbenennen' }))
      const input = within(screen.getByTestId('name-dialog')).getByLabelText('Name')
      await user.clear(input)
      await user.type(input, 'base{Enter}')
      expect(rename).toHaveBeenCalledWith({ from: 'roles/common', to: 'roles/base' })
    })

    it('asks before moving to the trash, and does it on confirmation', async () => {
      const trash = vi.spyOn(window.playwerk.workspace, 'trash')
      const user = userEvent.setup()
      show({ selected: 'notes.txt' })
      await user.click(screen.getByRole('button', { name: 'In den Papierkorb' }))
      const dialog = screen.getByTestId('trash-dialog')
      expect(dialog).toHaveTextContent('„notes.txt“ wird in den Papierkorb verschoben')
      expect(trash).not.toHaveBeenCalled()

      await user.click(within(dialog).getByRole('button', { name: 'In den Papierkorb' }))
      expect(trash).toHaveBeenCalledWith({ path: 'notes.txt' })
      await waitFor(() => expect(useExplorerStore.getState().selected).toBeUndefined())
    })

    it('keeps a dialog open when the focus moves elsewhere by itself (the editor finishing its start)', async () => {
      const user = userEvent.setup()
      show()
      const outside = document.createElement('button')
      document.body.appendChild(outside)
      await user.click(screen.getByRole('button', { name: 'Neue Datei' }))
      expect(screen.getByTestId('name-dialog')).toBeVisible()

      outside.focus()
      await new Promise((resolve) => setTimeout(resolve, 50))
      expect(screen.getByTestId('name-dialog')).toBeVisible()
      outside.remove()
    })

    it('does nothing when the trash question is cancelled', async () => {
      const trash = vi.spyOn(window.playwerk.workspace, 'trash')
      const user = userEvent.setup()
      show({ selected: 'notes.txt' })
      await user.click(screen.getByRole('button', { name: 'In den Papierkorb' }))
      await user.click(
        within(screen.getByTestId('trash-dialog')).getByRole('button', { name: 'Abbrechen' }),
      )
      expect(trash).not.toHaveBeenCalled()
      expect(screen.queryByTestId('trash-dialog')).not.toBeInTheDocument()
    })

    it('rename and trash need something selected', () => {
      show()
      expect(screen.getByRole('button', { name: 'Umbenennen' })).toBeDisabled()
      expect(screen.getByRole('button', { name: 'In den Papierkorb' })).toBeDisabled()
    })

    it('shows the selected entry, or the project, in the file manager', async () => {
      const reveal = vi.spyOn(window.playwerk.workspace, 'reveal')
      const user = userEvent.setup()
      show({ selected: 'site.yml' })
      await user.click(screen.getByRole('button', { name: 'Im Dateimanager zeigen' }))
      expect(reveal).toHaveBeenCalledWith({ path: 'site.yml' })

      useExplorerStore.setState({ selected: undefined })
      await user.click(screen.getByRole('button', { name: 'Im Dateimanager zeigen' }))
      expect(reveal).toHaveBeenLastCalledWith({ path: '' })
    })

    it('reads everything again on request', async () => {
      const list = vi.spyOn(window.playwerk.workspace, 'list')
      const status = vi.spyOn(window.playwerk.git, 'status')
      show()
      await userEvent.setup().click(screen.getByRole('button', { name: 'Aktualisieren' }))
      await waitFor(() => expect(status).toHaveBeenCalled())
      expect(list).toHaveBeenCalledWith({ dir: '' })
    })

    it('shows why an action failed', async () => {
      vi.spyOn(window.playwerk.workspace, 'trash').mockResolvedValue({
        ok: false,
        error: { code: 'forbidden', message: 'x' },
      })
      const user = userEvent.setup()
      show({ selected: 'notes.txt' })
      await user.click(screen.getByRole('button', { name: 'In den Papierkorb' }))
      await user.click(
        within(screen.getByTestId('trash-dialog')).getByRole('button', {
          name: 'In den Papierkorb',
        }),
      )
      expect(await screen.findByTestId('explorer-error')).toHaveTextContent(
        'Diese Aktion ist nicht erlaubt.',
      )
    })
  })

  describe('keyboard', () => {
    it('F2 renames and Delete asks about the trash, on the focused row', async () => {
      const user = userEvent.setup()
      show()
      screen.getByTestId('row-site.yml').focus()
      await user.keyboard('{F2}')
      expect(screen.getByTestId('name-dialog')).toBeVisible()
      await user.keyboard('{Escape}')
      await waitFor(() => expect(screen.queryByTestId('name-dialog')).not.toBeInTheDocument())

      screen.getByTestId('row-site.yml').focus()
      await user.keyboard('{Delete}')
      expect(screen.getByTestId('trash-dialog')).toBeVisible()
    })

    it('the arrow keys open and close a folder', async () => {
      vi.spyOn(window.playwerk.workspace, 'list').mockResolvedValue({ ok: true, value: roles })
      const user = userEvent.setup()
      show({ expanded: {} })
      screen.getByTestId('row-roles').focus()
      await user.keyboard('{ArrowRight}')
      expect(await screen.findByTestId('row-roles/common')).toBeVisible()
      await user.keyboard('{ArrowLeft}')
      expect(screen.queryByTestId('row-roles/common')).not.toBeInTheDocument()
    })
  })
})
