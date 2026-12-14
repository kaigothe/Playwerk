import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18n from '@renderer/i18n'
import { Palette } from './palette'

describe('Palette', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('de')
  })

  function setup() {
    const onAdd = vi.fn()
    const onNewRole = vi.fn()
    const { container } = render(
      <Palette
        onAdd={onAdd}
        onAddSnippet={vi.fn()}
        onAddRole={vi.fn()}
        onAddControl={vi.fn()}
        onNewRole={onNewRole}
      />,
    )
    const copy = () =>
      container.querySelector<HTMLElement>(
        '[data-testid="palette-entry"][data-module="ansible.builtin.copy"]',
      )!
    return { onAdd, copy, onNewRole }
  }

  it('shows the short name with the namespace below, and the full name as tooltip', () => {
    const entry = setup().copy()
    expect(within(entry).getByTestId('palette-entry-name')).toHaveTextContent(/^copy$/)
    expect(within(entry).getByTestId('palette-entry-namespace')).toHaveTextContent(
      'ansible.builtin',
    )
    expect(entry).toHaveAttribute('title', 'ansible.builtin.copy')
  })

  it('has icon buttons with a name, reachable by keyboard, that add a task or a handler', async () => {
    const { onAdd, copy } = setup()
    const user = userEvent.setup()
    const entry = copy()
    const buttons = within(entry).getAllByRole('button')
    expect(buttons).toHaveLength(2)
    for (const button of buttons) {
      expect(button).toHaveAccessibleName()
      expect(button).toHaveAttribute('title')
      expect(button).not.toHaveAttribute('tabindex', '-1')
    }
    // Tab reaches the first one; Enter and Space press it.
    buttons[0]!.focus()
    await user.keyboard('{Enter}')
    expect(onAdd).toHaveBeenLastCalledWith('ansible.builtin.copy', 'task')
    await user.tab()
    expect(document.activeElement).toBe(buttons[1])
    await user.keyboard(' ')
    expect(onAdd).toHaveBeenLastCalledWith('ansible.builtin.copy', 'handler')
  })

  it('offers a new role above the existing ones, as a button with a text', async () => {
    const { onNewRole } = setup()
    const button = screen.getByTestId('role-new')
    expect(button).toHaveTextContent('Neue Role …')
    await userEvent.setup().click(button)
    expect(onNewRole).toHaveBeenCalledOnce()
  })
})
