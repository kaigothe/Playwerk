import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { usePaletteStore } from '@renderer/commands/palette-store'
import { useInventoryStore } from '@renderer/stores/inventory-store'
import { useNavigationStore } from '@renderer/stores/navigation-store'
import { useProjectStore } from '@renderer/stores/project-store'
import { useCommandPaletteShortcut } from '@renderer/hooks/use-command-palette-shortcut'
import { CommandPalette } from './command-palette'

function Harness() {
  useCommandPaletteShortcut()
  return <CommandPalette />
}

beforeEach(() => {
  localStorage.clear()
  usePaletteStore.setState({ open: false, query: '', recent: [] })
  useNavigationStore.setState({ section: 'project' })
  useProjectStore.setState({ project: null })
  useInventoryStore.setState({ result: undefined })
})

describe('CommandPalette', () => {
  it('opens with Ctrl+K or Cmd+K, closes with it again, and starts empty', async () => {
    render(<Harness />)
    expect(screen.queryByTestId('command-palette')).not.toBeInTheDocument()
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true, metaKey: true })
    // Both modifiers held is neither combination: nothing.
    expect(screen.queryByTestId('command-palette')).not.toBeInTheDocument()
    const mac = /Mac/.test(navigator.platform)
    fireEvent.keyDown(window, mac ? { key: 'k', metaKey: true } : { key: 'k', ctrlKey: true })
    expect(await screen.findByTestId('command-palette')).toBeInTheDocument()
    expect(screen.getByTestId('palette-input')).toHaveValue('')
    fireEvent.keyDown(window, mac ? { key: 'k', metaKey: true } : { key: 'k', ctrlKey: true })
    await waitFor(() => expect(screen.queryByTestId('command-palette')).not.toBeInTheDocument())
  })

  it('finds a command by a few letters, and Enter runs it and closes the palette', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    act(() => usePaletteStore.getState().setOpen(true))
    await user.type(await screen.findByTestId('palette-input'), 'inventar')
    expect(screen.getByTestId('palette-item-cmd:go-inventory')).toHaveAttribute(
      'aria-selected',
      'true',
    )
    await user.keyboard('{Enter}')
    await waitFor(() => expect(useNavigationStore.getState().section).toBe('inventory'))
    expect(screen.queryByTestId('command-palette')).not.toBeInTheDocument()
  })

  it('moves with the arrow keys, and runs what a click chooses', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    act(() => usePaletteStore.getState().setOpen(true))
    const input = await screen.findByTestId('palette-input')
    await user.type(input, 'gehe')
    const options = screen.getAllByRole('option')
    expect(options[0]).toHaveAttribute('aria-selected', 'true')
    await user.keyboard('{ArrowDown}{ArrowDown}')
    expect(screen.getAllByRole('option')[2]).toHaveAttribute('aria-selected', 'true')
    await user.keyboard('{ArrowUp}')
    expect(screen.getAllByRole('option')[1]).toHaveAttribute('aria-selected', 'true')
    await user.click(screen.getByTestId('palette-item-cmd:go-editor'))
    await waitFor(() => expect(useNavigationStore.getState().section).toBe('editor'))
  })

  it('puts what was used last on top the next time, under a heading', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    act(() => usePaletteStore.getState().setOpen(true))
    await user.type(await screen.findByTestId('palette-input'), 'terminal')
    await user.click(screen.getByTestId('palette-item-cmd:go-terminal'))
    await waitFor(() => expect(useNavigationStore.getState().section).toBe('terminal'))

    act(() => usePaletteStore.getState().setOpen(true))
    await screen.findByTestId('command-palette')
    expect(screen.getAllByRole('option')[0]).toHaveAttribute(
      'data-testid',
      'palette-item-cmd:go-terminal',
    )
    expect(screen.getByText('Zuletzt verwendet')).toBeInTheDocument()
    expect(JSON.parse(localStorage.getItem('playwerk.recentCommands')!)).toEqual([
      'cmd:go-terminal',
    ])
  })

  it('offers the files of the project and the servers of the inventory, and the modules that fit', async () => {
    const user = userEvent.setup()
    useProjectStore.setState({ project: { path: '/p', name: 'p' } as never })
    useInventoryStore.setState({
      result: {
        status: 'ok',
        source: 'inventory/hosts.ini',
        model: { hosts: { web01: {} }, groups: {} } as never,
      },
    })
    vi.spyOn(window.playwerk.workspace, 'paths').mockResolvedValue({
      ok: true,
      value: ['site.yml', 'roles/web/tasks/main.yml'],
    })
    vi.spyOn(window.playwerk.modules, 'search').mockResolvedValue({
      ok: true,
      value: {
        hits: [
          {
            name: 'ansible.builtin.copy',
            type: 'module',
            collection: 'ansible.builtin',
            shortDescription: 'Copy files',
          },
        ],
        total: 1,
        collections: [],
        status: { state: 'idle' },
        ai: { state: 'off' },
      },
    })
    render(<Harness />)
    act(() => usePaletteStore.getState().setOpen(true))
    const input = await screen.findByTestId('palette-input')
    await user.type(input, 'main')
    expect(
      await screen.findByTestId('palette-item-file:roles/web/tasks/main.yml'),
    ).toHaveTextContent('roles/web/tasks')
    await user.clear(input)
    await user.type(input, 'web01')
    expect(await screen.findByTestId('palette-item-host:web01')).toBeInTheDocument()
    expect(screen.getByTestId('palette-item-terminal:web01')).toBeInTheDocument()
    await user.clear(input)
    await user.type(input, 'copy')
    expect(
      await screen.findByTestId('palette-item-module:ansible.builtin.copy'),
    ).toBeInTheDocument()
    await user.click(screen.getByTestId('palette-item-module:ansible.builtin.copy'))
    await waitFor(() => expect(useNavigationStore.getState().section).toBe('modules'))
  })

  it('says so when nothing fits', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    act(() => usePaletteStore.getState().setOpen(true))
    await user.type(await screen.findByTestId('palette-input'), 'qqqqzzzz')
    expect(screen.getByText('Nichts gefunden.')).toBeInTheDocument()
  })
})
