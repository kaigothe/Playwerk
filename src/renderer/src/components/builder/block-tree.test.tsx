import { fireEvent, render, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { parseBlocks } from '@shared/blocks/model'
import type { EditorDiagnostic } from '@shared/lsp'
import { BlockTree } from './block-tree'
import type { TreeActions } from './block-tree'

const text = `- name: Web
  hosts: web
  tasks:
    - name: First
      ansible.builtin.ping:
    - name: Second
      ansible.builtin.ping:
    - &anchor
      name: Odd
      ansible.builtin.ping:
    - name: Group
      block:
        - name: Inner
          ansible.builtin.ping:
  handlers:
    - name: Restart
      ansible.builtin.service:
        name: x
`

function setup(over: { diagnostics?: EditorDiagnostic[] } = {}) {
  const blocks = parseBlocks(text).blocks
  const actions: TreeActions = {
    select: vi.fn(),
    move: vi.fn(),
    insertModule: vi.fn(),
    insertSnippet: vi.fn(),
    insertRole: vi.fn(),
    remove: vi.fn(),
  }
  render(
    <BlockTree
      blocks={blocks}
      selectedId={undefined}
      diagnostics={over.diagnostics ?? []}
      actions={actions}
    />,
  )
  return { blocks, actions }
}

const row = (name: string) =>
  screen
    .getAllByTestId('block-row')
    .find((candidate) => candidate.getAttribute('data-name') === name)!

describe('the tree of building blocks', () => {
  it('shows plays with their tasks, blocks and handlers, each list under its heading', () => {
    setup()
    expect(
      screen.getAllByTestId('block-section').map((s) => s.getAttribute('data-section')),
    ).toEqual(['top', 'tasks', 'block', 'handlers'])
    expect(row('Restart').getAttribute('data-type')).toBe('handler')
    expect(row('Group').getAttribute('data-type')).toBe('block')
    expect(row('Inner').getAttribute('aria-level')).toBe('3')
  })

  it('shows a block it does not take apart differently and says why', () => {
    setup()
    const raw = screen
      .getAllByTestId('block-row')
      .find((r) => r.getAttribute('data-type') === 'raw')!
    expect(raw.className).toContain('border-dashed')
    expect(raw).toHaveTextContent(/Anker|anchor/i)
  })

  it('folds a block away and back', () => {
    setup()
    expect(
      screen.getAllByTestId('block-row').some((r) => r.getAttribute('data-name') === 'Inner'),
    ).toBe(true)
    fireEvent.click(within(row('Group')).getByTestId('block-toggle'))
    expect(
      screen.getAllByTestId('block-row').some((r) => r.getAttribute('data-name') === 'Inner'),
    ).toBe(false)
    fireEvent.click(within(row('Group')).getByTestId('block-toggle'))
    expect(
      screen.getAllByTestId('block-row').some((r) => r.getAttribute('data-name') === 'Inner'),
    ).toBe(true)
  })

  it('shows the findings of the language server at the block they are in', () => {
    const finding = (line: number, message: string): EditorDiagnostic => ({
      line,
      column: 1,
      endLine: line,
      endColumn: 5,
      severity: 'error',
      message,
      source: 'ansible-lint',
    })
    setup({ diagnostics: [finding(5, 'bad module'), finding(5, 'again'), finding(7, 'other')] })
    expect(within(row('First')).getByTestId('block-diagnostics')).toHaveTextContent('2')
    expect(within(row('Second')).getByTestId('block-diagnostics')).toHaveTextContent('1')
    expect(within(row('Restart')).queryByTestId('block-diagnostics')).toBeNull()
  })

  it('selects on click and with the keyboard, and moves with Alt and the arrow keys', () => {
    const { actions, blocks } = setup()
    const tasks = blocks[0]!.sections.find((section) => section.key === 'tasks')!.blocks
    fireEvent.click(row('Second'))
    expect(actions.select).toHaveBeenCalledWith(tasks[1]!.id)

    fireEvent.keyDown(row('Second'), { key: 'ArrowUp', altKey: true })
    expect(actions.move).toHaveBeenCalledWith(tasks[1]!.path, {
      parent: [0],
      section: 'tasks',
      index: 0,
    })
    fireEvent.keyDown(row('First'), { key: 'ArrowDown', altKey: true })
    // The index counts the list before the move: after the next one is 2.
    expect(actions.move).toHaveBeenCalledWith(tasks[0]!.path, {
      parent: [0],
      section: 'tasks',
      index: 2,
    })
    // The first one cannot go further up.
    fireEvent.keyDown(row('First'), { key: 'ArrowUp', altKey: true })
    expect(actions.move).toHaveBeenCalledTimes(2)
  })

  it('deletes with the Delete key and walks with the arrow keys', () => {
    const { actions, blocks } = setup()
    fireEvent.keyDown(row('Restart'), { key: 'Delete' })
    expect(actions.remove).toHaveBeenCalledWith(
      blocks[0]!.sections.find((section) => section.key === 'handlers')!.blocks[0],
    )
    fireEvent.keyDown(row('Web'), { key: 'ArrowDown' })
    expect(actions.select).toHaveBeenCalledWith(blocks[0]!.sections[0]!.blocks[0]!.id)
  })

  it('has a place to drop at the start and after every block of a list', () => {
    setup()
    const tasks = screen
      .getAllByTestId('block-section')
      .find((section) => section.getAttribute('data-section') === 'tasks')!
    // First, Second, Odd (raw), Group: four blocks, five places.
    expect(within(tasks).getAllByTestId('drop-zone').length).toBeGreaterThanOrEqual(5)
  })

  it('shows the roles of a play as role blocks under their own heading', () => {
    const roles = '- hosts: all\n  roles:\n    - nginx\n    - { role: users, port: 1 }\n'
    const actions: TreeActions = {
      select: vi.fn(),
      move: vi.fn(),
      insertModule: vi.fn(),
      insertSnippet: vi.fn(),
      insertRole: vi.fn(),
      remove: vi.fn(),
    }
    render(
      <BlockTree
        blocks={parseBlocks(roles).blocks}
        selectedId={undefined}
        diagnostics={[]}
        actions={actions}
      />,
    )
    expect(
      screen.getAllByTestId('block-section').map((section) => section.getAttribute('data-section')),
    ).toEqual(['top', 'roles'])
    const rows = screen
      .getAllByTestId('block-row')
      .filter((r) => r.getAttribute('data-type') === 'role')
    expect(rows.map((r) => r.getAttribute('data-name'))).toEqual(['nginx', 'users'])
  })
})
