import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18n from '@renderer/i18n'
import { parseBlocks } from '@shared/blocks/model'
import { useInventoryStore } from '@renderer/stores/inventory-store'
import { PlayForm } from './play-form'

const text = `- name: Web
  hosts: web
  become: true
  serial: 2
  custom_key: x
  tasks:
    - name: One
      ansible.builtin.ping:
`
const off = `- name: Web
  hosts: all
  tasks: []
`

function setup(source: string, onChange = vi.fn()) {
  const block = parseBlocks(source).blocks[0]!
  render(<PlayForm text={source} block={block} onChange={onChange} />)
  return { onChange }
}

describe('PlayForm', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('de')
    useInventoryStore.setState({ result: undefined })
  })

  it('shows the general fields and opens only the groups that have a key set', () => {
    setup(text)
    const general = screen.getByTestId('play-group-general')
    for (const name of ['name', 'hosts', 'become', 'become_user', 'gather_facts', 'tags'])
      expect(within(general).getByTestId(`field-${name}`)).toBeVisible()
    expect(within(general).getByTestId('field-name')).toHaveValue('Web')
    expect(screen.getByTestId('play-group-flow')).toHaveAttribute('data-open')
    expect(screen.getByTestId('play-group-flow')).toHaveProperty('open', true)
    for (const group of ['access', 'check', 'vars', 'advanced'])
      expect(screen.getByTestId(`play-group-${group}`)).not.toHaveAttribute('data-open')
  })

  it('locks become_user while become is off, and unlocks it with become on', () => {
    const off1 = setup(off)
    expect(screen.getByTestId('field-become_user')).toBeDisabled()
    expect(off1.onChange).not.toHaveBeenCalled()
  })

  it('can be typed into when become is on', async () => {
    const { onChange } = setup(text)
    const input = screen.getByTestId('field-become_user')
    expect(input).toBeEnabled()
    await userEvent.setup().type(input, 'root')
    await userEvent.setup().tab()
    expect(onChange).toHaveBeenCalledWith(
      ['become_user'],
      expect.objectContaining({ name: 'become_user' }),
      'root',
      false,
    )
  })

  it('lists keys the form does not know, read-only, and never the sections', () => {
    setup(text)
    const others = screen.getByTestId('play-others')
    expect(within(others).getByTestId('play-other')).toHaveAttribute('data-key', 'custom_key')
    expect(others).not.toHaveTextContent('tasks')
  })

  it('shows the free-text keys with a hint, and the default as placeholder, not as a value', () => {
    setup(off)
    expect(screen.getByTestId('field-gather_facts')).toHaveValue('')
    expect(screen.getByTestId('field-gather_facts')).toHaveTextContent('Standard: true')
    expect(screen.getByTestId('field-become_method')).toHaveAttribute(
      'placeholder',
      expect.stringContaining('sudo'),
    )
  })

  it('adds, changes and removes variables of the play, one below the other', async () => {
    const source = '- name: Web\n  hosts: all\n  vars:\n    port: 80\n  tasks: []\n'
    const { onChange } = setup(source)
    const user = userEvent.setup()
    expect(screen.getByTestId('play-var')).toHaveAttribute('data-name', 'port')

    await user.type(screen.getByTestId('play-var-new-name'), 'user')
    await user.type(screen.getByTestId('play-var-new-value'), 'www')
    await user.click(screen.getByTestId('play-var-add'))
    expect(onChange).toHaveBeenLastCalledWith(
      ['vars'],
      expect.objectContaining({ name: 'vars' }),
      JSON.stringify({ port: 80, user: 'www' }),
      true,
    )

    const value = screen.getByTestId('play-var-value')
    await user.clear(value)
    await user.type(value, '8080')
    await user.tab()
    expect(onChange).toHaveBeenLastCalledWith(
      ['vars'],
      expect.anything(),
      JSON.stringify({ port: 8080 }),
      true,
    )

    // The last variable removed: the key goes (an empty text removes it).
    await user.click(screen.getByTestId('play-var-remove'))
    expect(onChange).toHaveBeenLastCalledWith(['vars'], expect.anything(), '', true)
  })
})
