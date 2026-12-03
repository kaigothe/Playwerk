import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { LibraryEntry } from '@shared/var-library'
import { useLibraryStore } from '@renderer/stores/library-store'
import { LibraryPanel } from './library-panel'

const entry = (over: Partial<LibraryEntry>): LibraryEntry => ({
  name: 'port',
  kind: 'inventory',
  roles: [],
  description: '',
  documented: false,
  definitions: 1,
  usages: 0,
  uncertain: false,
  ...over,
})

const entries = [
  entry({ name: 'port', description: 'The port.', documented: true, type: 'int' }),
  entry({ name: 'role_var', kind: 'role', roles: ['web'] }),
  entry({ name: 'dyn', uncertain: true, documented: true, description: 'Set at run time.' }),
]

beforeEach(() => {
  useLibraryStore.setState({
    library: undefined,
    search: '',
    filter: 'all',
    selected: undefined,
    info: undefined,
    saved: undefined,
  })
  vi.spyOn(window.playwerk.library, 'list').mockResolvedValue({
    ok: true,
    value: { entries, problems: [] },
  })
  vi.spyOn(window.playwerk.model, 'lookup').mockResolvedValue({
    ok: true,
    value: { name: 'port', definitions: [], usages: [] },
  })
})

describe('LibraryPanel', () => {
  it('lists every variable, marks the undocumented ones and counts them', async () => {
    render(<LibraryPanel />)
    expect(await screen.findByTestId('library-port')).toBeTruthy()
    expect(
      within(screen.getByTestId('library-role_var')).getByTestId('library-undocumented'),
    ).toBeTruthy()
    expect(
      within(screen.getByTestId('library-port')).queryByTestId('library-undocumented'),
    ).toBeNull()
    expect(screen.getByTestId('library-count').textContent).toContain('3')
    expect(screen.getByTestId('library-count').textContent).toContain('1 ohne')
  })

  it('narrows the list by search and by filter', async () => {
    render(<LibraryPanel />)
    await screen.findByTestId('library-port')
    await userEvent.selectOptions(screen.getByTestId('library-filter'), 'undocumented')
    expect(screen.queryByTestId('library-port')).toBeNull()
    expect(screen.getByTestId('library-role_var')).toBeTruthy()
    await userEvent.selectOptions(screen.getByTestId('library-filter'), 'uncertain')
    expect(screen.getByTestId('library-dyn')).toBeTruthy()
    expect(screen.queryByTestId('library-role_var')).toBeNull()
    await userEvent.selectOptions(screen.getByTestId('library-filter'), 'all')
    await userEvent.type(screen.getByTestId('library-search'), 'run time')
    expect(screen.getByTestId('library-dyn')).toBeTruthy()
    expect(screen.queryByTestId('library-port')).toBeNull()
  })

  it('writes the edited description and says where it went', async () => {
    const write = vi
      .spyOn(window.playwerk.library, 'setDescription')
      .mockResolvedValue({ ok: true, value: { status: 'ok', path: 'docs/variables.yml' } })
    render(<LibraryPanel />)
    await userEvent.click(await screen.findByTestId('library-port'))
    const description = await screen.findByTestId('library-description')
    expect((screen.getByTestId('library-save') as HTMLButtonElement).disabled).toBe(true)
    expect(screen.getByTestId('library-target').textContent).toContain('docs/variables.yml')

    await userEvent.clear(description)
    await userEvent.type(description, 'New text')
    await userEvent.click(screen.getByTestId('library-save'))
    expect(write).toHaveBeenCalledWith({
      name: 'port',
      description: 'New text',
      type: 'int',
      example: '',
    })
    expect((await screen.findByTestId('library-saved')).textContent).toContain('docs/variables.yml')
  })

  it("points a role variable to the role's argument_specs and shows a refusal", async () => {
    vi.spyOn(window.playwerk.library, 'setDescription').mockResolvedValue({
      ok: true,
      value: { status: 'invalid', message: 'Broken YAML' },
    })
    render(<LibraryPanel />)
    await userEvent.click(await screen.findByTestId('library-role_var'))
    expect((await screen.findByTestId('library-target')).textContent).toContain(
      'roles/web/meta/argument_specs.yml',
    )
    await userEvent.type(screen.getByTestId('library-description'), 'x')
    await userEvent.click(screen.getByTestId('library-save'))
    expect((await screen.findByTestId('library-error')).textContent).toBe('Broken YAML')
  })

  it('shows a description file that could not be read', async () => {
    vi.spyOn(window.playwerk.library, 'list').mockResolvedValue({
      ok: true,
      value: { entries, problems: [{ path: 'docs/variables.yml', message: 'bad' }] },
    })
    render(<LibraryPanel />)
    expect((await screen.findByTestId('library-problem')).textContent).toContain(
      'docs/variables.yml',
    )
  })
})
