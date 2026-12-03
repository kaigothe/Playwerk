import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useEditorStore, type EditorTab } from '@renderer/stores/editor-store'
import { EditorView } from './editor-view'

// Monaco needs a real browser; the view is tested with a stand-in for the text area.
vi.mock('./monaco-host', () => ({
  MonacoHost: ({ tabId, path, onSave }: { tabId: string; path: string; onSave: () => void }) => (
    <div data-testid="host" data-tab={tabId} data-path={path}>
      <button onClick={onSave}>host-save</button>
    </div>
  ),
}))

const tab = (overrides: Partial<EditorTab> & { id: string; path: string }): EditorTab => ({
  name: overrides.path.split('/').pop()!,
  status: 'text',
  mtimeMs: 1,
  bom: false,
  dirty: false,
  external: 'none',
  saving: false,
  vaultId: undefined,
  error: undefined,
  ...overrides,
})

function show(
  tabs: EditorTab[],
  activeId = tabs[0]?.id,
  extra: Partial<ReturnType<typeof useEditorStore.getState>> = {},
) {
  useEditorStore.setState({ tabs, activeId, closing: undefined, jump: undefined, ...extra })
  return render(<EditorView />)
}

beforeEach(() => {
  useEditorStore.setState({ tabs: [], activeId: undefined, closing: undefined, jump: undefined })
})

describe('EditorView', () => {
  it('tells what to do when nothing is open', () => {
    show([])
    expect(screen.getByText(/Öffne eine Datei im Dateibaum/)).toBeVisible()
    expect(screen.queryByTestId('host')).not.toBeInTheDocument()
  })

  it('shows a tab per file and the text of the active one', () => {
    show([tab({ id: 't1', path: 'site.yml' }), tab({ id: 't2', path: 'roles/web/main.yml' })], 't2')
    expect(screen.getByRole('tab', { name: 'site.yml' })).toHaveAttribute('aria-selected', 'false')
    expect(screen.getByRole('tab', { name: 'main.yml' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByTestId('host')).toHaveAttribute('data-path', 'roles/web/main.yml')
  })

  it('switches to another tab on click', async () => {
    show([tab({ id: 't1', path: 'a.yml' }), tab({ id: 't2', path: 'b.yml' })], 't1')
    await userEvent.setup().click(screen.getByRole('tab', { name: 'b.yml' }))
    expect(screen.getByTestId('host')).toHaveAttribute('data-tab', 't2')
  })

  it('marks a tab with unsaved changes, in words as well as with a dot', () => {
    show([tab({ id: 't1', path: 'a.yml', dirty: true }), tab({ id: 't2', path: 'b.yml' })])
    expect(
      within(screen.getByTestId('tab-a.yml')).getByLabelText('Ungespeicherte Änderungen'),
    ).toBeVisible()
    expect(
      within(screen.getByTestId('tab-b.yml')).queryByTestId('dirty-marker'),
    ).not.toBeInTheDocument()
  })

  describe('saving', () => {
    it('saves with Cmd/Ctrl+S, also when the focus is not in the text', () => {
      const save = vi.fn().mockResolvedValue(true)
      useEditorStore.setState({ save })
      show([tab({ id: 't1', path: 'a.yml', dirty: true })])
      fireEvent.keyDown(window, { key: 's', ctrlKey: true })
      fireEvent.keyDown(window, { key: 'S', metaKey: true })
      expect(save).toHaveBeenCalledTimes(2)
      expect(save).toHaveBeenCalledWith('t1')
    })

    it('does not react to a plain "s", and does not save something that is no text', () => {
      const save = vi.fn()
      useEditorStore.setState({ save })
      show([tab({ id: 't1', path: 'v.yml', status: 'vault' })])
      fireEvent.keyDown(window, { key: 's', ctrlKey: true })
      fireEvent.keyDown(window, { key: 's' })
      expect(save).not.toHaveBeenCalled()
    })

    it('saves through the editor itself, too', async () => {
      const save = vi.fn().mockResolvedValue(true)
      useEditorStore.setState({ save })
      show([tab({ id: 't1', path: 'a.yml' })])
      await userEvent.setup().click(screen.getByText('host-save'))
      expect(save).toHaveBeenCalledWith('t1')
    })

    it('shows why saving failed, but not for a conflict (the banner covers that)', () => {
      const { unmount } = show([tab({ id: 't1', path: 'a.yml', error: 'forbidden' })])
      expect(screen.getByTestId('editor-error')).toHaveTextContent(
        'Diese Aktion ist nicht erlaubt.',
      )
      unmount()
      show([tab({ id: 't1', path: 'a.yml', error: 'conflict', external: 'changed' })])
      expect(screen.queryByTestId('editor-error')).not.toBeInTheDocument()
    })
  })

  describe('closing', () => {
    it('closes a clean tab with its close button', async () => {
      show([tab({ id: 't1', path: 'a.yml' }), tab({ id: 't2', path: 'b.yml' })])
      await userEvent.setup().click(screen.getByLabelText('a.yml schließen'))
      expect(useEditorStore.getState().tabs.map((t) => t.id)).toEqual(['t2'])
      expect(screen.queryByTestId('close-dialog')).not.toBeInTheDocument()
    })

    it('asks when there are unsaved changes: cancel keeps the tab as it is', async () => {
      show([tab({ id: 't1', path: 'a.yml', dirty: true })])
      const user = userEvent.setup()
      await user.click(screen.getByLabelText('a.yml schließen'))
      const dialog = screen.getByTestId('close-dialog')
      expect(dialog).toHaveTextContent('„a.yml“ hat ungespeicherte Änderungen.')

      await user.click(within(dialog).getByRole('button', { name: 'Abbrechen' }))
      expect(useEditorStore.getState().tabs).toHaveLength(1)
      expect(screen.queryByTestId('close-dialog')).not.toBeInTheDocument()
    })

    it('"Nicht speichern" closes without writing', async () => {
      const save = vi.fn()
      useEditorStore.setState({ save })
      show([tab({ id: 't1', path: 'a.yml', dirty: true })])
      const user = userEvent.setup()
      await user.click(screen.getByLabelText('a.yml schließen'))
      await user.click(
        within(screen.getByTestId('close-dialog')).getByRole('button', { name: 'Nicht speichern' }),
      )
      expect(save).not.toHaveBeenCalled()
      expect(useEditorStore.getState().tabs).toEqual([])
    })

    it('"Speichern" saves, and closes only when the save worked', async () => {
      const save = vi.fn().mockResolvedValue(true)
      useEditorStore.setState({ save })
      show([tab({ id: 't1', path: 'a.yml', dirty: true })])
      const user = userEvent.setup()
      await user.click(screen.getByLabelText('a.yml schließen'))
      await user.click(
        within(screen.getByTestId('close-dialog')).getByRole('button', { name: 'Speichern' }),
      )
      expect(save).toHaveBeenCalledWith('t1')
      await vi.waitFor(() => expect(useEditorStore.getState().tabs).toEqual([]))
    })

    it('keeps the tab when the save fails', async () => {
      const save = vi.fn().mockResolvedValue(false)
      useEditorStore.setState({ save })
      show([tab({ id: 't1', path: 'a.yml', dirty: true })])
      const user = userEvent.setup()
      await user.click(screen.getByLabelText('a.yml schließen'))
      await user.click(
        within(screen.getByTestId('close-dialog')).getByRole('button', { name: 'Speichern' }),
      )
      await vi.waitFor(() => expect(save).toHaveBeenCalled())
      expect(useEditorStore.getState().tabs).toHaveLength(1)
    })
  })

  describe('a file that changed on disk', () => {
    it('offers to reload or to keep the own version when the file changed', async () => {
      const reload = vi.fn()
      const overwrite = vi.fn()
      useEditorStore.setState({ reload, overwrite })
      show([tab({ id: 't1', path: 'a.yml', dirty: true, external: 'changed' })])
      const banner = screen.getByTestId('external-banner')
      expect(banner).toHaveTextContent('außerhalb von Playwerk geändert')

      const user = userEvent.setup()
      await user.click(within(banner).getByRole('button', { name: /Neu laden/ }))
      expect(reload).toHaveBeenCalledWith('t1')
      await user.click(within(banner).getByRole('button', { name: 'Meine Version speichern' }))
      expect(overwrite).toHaveBeenCalledWith('t1')
    })

    it('offers to save again or to close the tab when the file is gone', async () => {
      const overwrite = vi.fn()
      useEditorStore.setState({ overwrite })
      show([tab({ id: 't1', path: 'a.yml', external: 'deleted' })])
      const banner = screen.getByTestId('external-banner')
      expect(banner).toHaveTextContent('gelöscht oder verschoben')
      expect(within(banner).queryByRole('button', { name: /Neu laden/ })).not.toBeInTheDocument()

      const user = userEvent.setup()
      await user.click(within(banner).getByRole('button', { name: 'Erneut speichern' }))
      expect(overwrite).toHaveBeenCalledWith('t1')
      await user.click(within(banner).getByRole('button', { name: 'Tab schließen' }))
      expect(useEditorStore.getState().tabs).toEqual([])
    })

    it('shows no banner for a file that is as it was', () => {
      show([tab({ id: 't1', path: 'a.yml' })])
      expect(screen.queryByTestId('external-banner')).not.toBeInTheDocument()
    })
  })

  describe('files that are not edited as text', () => {
    it.each([
      ['vault', /mit Ansible Vault verschlüsselt/],
      ['binary', /keine Textdatei/],
      ['too-large', /zu groß/],
    ] as const)('says why a %s file is not shown', async (status, text) => {
      show([tab({ id: 't1', path: 'f', status })])
      expect(screen.getByTestId(`notice-${status}`)).toHaveTextContent(text)
      expect(screen.queryByTestId('host')).not.toBeInTheDocument()
      await userEvent.setup().click(screen.getByRole('button', { name: 'Tab schließen' }))
      expect(useEditorStore.getState().tabs).toEqual([])
    })

    it('shows the reason when a file could not be opened', () => {
      show([tab({ id: 't1', path: 'f', status: 'error', error: 'not-found' })])
      expect(screen.getByTestId('notice-error')).toHaveTextContent('Nicht gefunden.')
    })

    it('shows a loading animation while a file is being read', () => {
      show([tab({ id: 't1', path: 'f', status: 'loading' })])
      expect(screen.getByTestId('editor-loading')).toHaveTextContent('Datei wird geöffnet')
    })
  })
})
