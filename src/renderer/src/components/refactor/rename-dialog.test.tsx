import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { RenameHit, RenameReply } from '@shared/refactor/types'
import { useEditorStore, type EditorTab } from '@renderer/stores/editor-store'
import { useRenameStore } from '@renderer/stores/rename-store'
import { RenameDialog } from './rename-dialog'

const hit = (path: string, line: number, role: RenameHit['role'] = 'use'): RenameHit => ({
  id: `${path}:${line}`,
  path,
  line,
  column: 9,
  start: line * 10,
  length: 4,
  role,
  context: '  msg: "{{ port }}"',
})

const reply = (over: Partial<RenameReply> = {}): RenameReply => ({
  id: 'plan-1',
  kind: 'variable',
  from: 'port',
  to: 'http_port',
  hits: [hit('a.yml', 3, 'definition'), hit('a.yml', 6), hit('b.yml', 2)],
  conflicts: [],
  notices: [],
  incomplete: false,
  ...over,
})

function setup(plan: RenameReply = reply()) {
  const planCall = vi
    .spyOn(window.playwerk.refactor, 'plan')
    .mockResolvedValue({ ok: true, value: plan })
  const applyCall = vi
    .spyOn(window.playwerk.refactor, 'apply')
    .mockResolvedValue({ ok: true, value: { id: 'done-1', files: 2, places: 2 } })
  const undoCall = vi
    .spyOn(window.playwerk.refactor, 'undo')
    .mockResolvedValue({ ok: true, value: { files: 2 } })
  render(<RenameDialog />)
  act(() => useRenameStore.getState().openAt('port: 80\n', 1, 2, 'a.yml'))
  return { planCall, applyCall, undoCall }
}

beforeEach(() => {
  useRenameStore.getState().close()
  useEditorStore.setState({ tabs: [] })
})

describe('RenameDialog', () => {
  it('opens with the name under the cursor, and previews after typing the new one', async () => {
    const { planCall } = setup()
    expect(screen.getByTestId('rename-from')).toHaveValue('port')
    expect(screen.getByTestId('rename-apply')).toBeDisabled()
    const to = screen.getByTestId('rename-to')
    await userEvent.clear(to)
    await userEvent.type(to, 'http_port{Enter}')
    expect(planCall).toHaveBeenCalledWith({ kind: 'variable', from: 'port', to: 'http_port' })
    expect(await screen.findByTestId('rename-summary')).toHaveTextContent(
      '3 von 3 Stellen in 2 Dateien',
    )
    expect(screen.getAllByTestId('rename-hit')).toHaveLength(3)
    expect(screen.getByTestId('rename-apply')).toBeEnabled()
  })

  it('leaves out single places and a whole file, and applies the rest', async () => {
    const { applyCall } = setup()
    await userEvent.clear(screen.getByTestId('rename-to'))
    await userEvent.type(screen.getByTestId('rename-to'), 'http_port{Enter}')
    await screen.findByTestId('rename-preview')
    await userEvent.click(screen.getByLabelText('a.yml, Zeile 6'))
    await userEvent.click(screen.getByLabelText('Alle Stellen in b.yml'))
    expect(screen.getByTestId('rename-summary')).toHaveTextContent('1 von 3 Stellen')
    expect(screen.getByTestId('rename-apply')).toHaveTextContent('Umbenennen (1)')
    await userEvent.click(screen.getByTestId('rename-apply'))
    expect(applyCall).toHaveBeenCalledWith({
      id: 'plan-1',
      exclude: expect.arrayContaining(['a.yml:6', 'b.yml:2']),
    })
    expect(applyCall.mock.calls[0]![0].exclude).toHaveLength(2)
    expect(await screen.findByTestId('rename-result')).toHaveTextContent('in 2 Dateien')
  })

  it('takes the change back from the result', async () => {
    const { undoCall } = setup()
    await userEvent.clear(screen.getByTestId('rename-to'))
    await userEvent.type(screen.getByTestId('rename-to'), 'http_port{Enter}')
    await screen.findByTestId('rename-preview')
    await userEvent.click(screen.getByTestId('rename-apply'))
    await userEvent.click(await screen.findByTestId('rename-undo'))
    expect(undoCall).toHaveBeenCalledWith({ id: 'done-1' })
    expect(await screen.findByTestId('rename-result')).toHaveTextContent('rückgängig')
    expect(screen.queryByTestId('rename-undo')).toBeNull()
  })

  it('does not apply over a name that exists until the user agrees', async () => {
    setup(reply({ conflicts: [{ code: 'exists', count: 2, files: 1 }] }))
    await userEvent.clear(screen.getByTestId('rename-to'))
    await userEvent.type(screen.getByTestId('rename-to'), 'http_port{Enter}')
    const conflict = await screen.findByTestId('rename-conflict')
    expect(screen.getByTestId('rename-apply')).toBeDisabled()
    await userEvent.click(within(conflict).getByRole('checkbox'))
    expect(screen.getByTestId('rename-apply')).toBeEnabled()
  })

  it('shows why a name is refused and the notes about places it cannot follow', async () => {
    setup(
      reply({
        hits: [],
        error: 'invalid',
      }),
    )
    await userEvent.clear(screen.getByTestId('rename-to'))
    await userEvent.type(screen.getByTestId('rename-to'), 'my-port{Enter}')
    expect(await screen.findByTestId('rename-problem')).toHaveTextContent('nicht erlaubt')
    expect(screen.getByTestId('rename-apply')).toBeDisabled()
  })

  it('lists the notes, and blocks while an affected file has unsaved changes', async () => {
    setup(
      reply({
        notices: [{ code: 'dynamic', path: 'a.yml', line: 6, detail: 'port' }],
      }),
    )
    useEditorStore.setState({
      tabs: [{ id: 't1', path: 'b.yml', dirty: true } as unknown as EditorTab],
    })
    await userEvent.clear(screen.getByTestId('rename-to'))
    await userEvent.type(screen.getByTestId('rename-to'), 'http_port{Enter}')
    expect(await screen.findByTestId('rename-notices')).toHaveTextContent('a.yml, Zeile 6')
    expect(screen.getByTestId('rename-unsaved')).toHaveTextContent('b.yml')
    expect(screen.getByTestId('rename-apply')).toBeDisabled()
    await waitFor(() => expect(screen.getByTestId('rename-unsaved')).toBeInTheDocument())
  })

  it('asks for the old name when nothing is under the cursor', async () => {
    setup()
    act(() => useRenameStore.getState().openAt('- name: Task\n', 1, 4, 'a.yml'))
    expect(screen.getByTestId('rename-from')).toHaveValue('')
    expect(screen.getByTestId('rename-preview-button')).toBeDisabled()
    await userEvent.type(screen.getByTestId('rename-from'), 'port')
    await userEvent.type(screen.getByTestId('rename-to'), 'x')
    expect(screen.getByTestId('rename-preview-button')).toBeEnabled()
  })
})
