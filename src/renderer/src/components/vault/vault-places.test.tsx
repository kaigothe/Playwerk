import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { VaultOverview } from '@shared/vault'
import { useNavigationStore } from '@renderer/stores/navigation-store'
import { useVaultStore } from '@renderer/stores/vault-store'
import { VaultPlaces } from './vault-places'

const overview: VaultOverview = {
  incomplete: false,
  files: [{ path: 'group_vars/all/vault.yml', id: 'default' }],
  values: [
    { path: 'group_vars/web.yml', line: 2, name: 'db_password', id: 'prod' },
    { path: 'group_vars/web.yml', line: 5, name: 'api_key', id: 'default' },
  ],
  gaps: [{ path: 'group_vars/db.yml', line: 3, variable: 'root_password' }],
}

function answer(value: VaultOverview) {
  vi.spyOn(window.playwerk.vault, 'overview').mockResolvedValue({ ok: true, value } as never)
}

beforeEach(() => {
  vi.restoreAllMocks()
  useVaultStore.setState({
    status: {
      storage: 'keychain',
      ids: [{ id: 'prod', unlocked: true, stored: false, declared: true, files: 1 }],
    },
    ask: vi.fn(),
  })
  answer(overview)
})

describe('where something is encrypted', () => {
  it('lists the places by file: whole files and single values, with their ID and line', async () => {
    render(<VaultPlaces />)
    const rows = await screen.findAllByTestId('vault-place')
    expect(rows.map((row) => row.getAttribute('data-path'))).toEqual([
      'group_vars/all/vault.yml',
      'group_vars/web.yml',
    ])
    const entries = within(rows[1]!).getAllByTestId('vault-place-entry')
    expect(entries[0]).toHaveTextContent('Zeile 2 · db_password · ID prod')
    expect(entries[1]).toHaveTextContent('Zeile 5 · api_key · ID default')
    expect(within(rows[0]!).getByTestId('vault-place-entry')).toHaveTextContent(
      'ganze Datei · ID default',
    )
  })

  it('filters by ID and by kind', async () => {
    const user = userEvent.setup()
    render(<VaultPlaces />)
    await screen.findAllByTestId('vault-place')
    await user.selectOptions(screen.getByTestId('vault-filter-id'), 'prod')
    expect(screen.getAllByTestId('vault-place-entry')).toHaveLength(1)
    await user.selectOptions(screen.getByTestId('vault-filter-id'), '')
    await user.selectOptions(screen.getByTestId('vault-filter-kind'), 'file')
    expect(screen.getAllByTestId('vault-place-entry')).toHaveLength(1)
    expect(screen.getByTestId('vault-place-entry')).toHaveAttribute('data-kind', 'file')
  })

  it('opens the file in the editor at the line when a value is clicked', async () => {
    const user = userEvent.setup()
    render(<VaultPlaces />)
    const row = (await screen.findAllByTestId('vault-place'))[1]!
    await user.click(within(row).getAllByRole('button')[1]!)
    expect(useNavigationStore.getState().section).toBe('editor')
  })

  it('shows plain text secrets by name and place, and encrypts one with an unlocked ID', async () => {
    const user = userEvent.setup()
    const encrypt = vi
      .spyOn(window.playwerk.check, 'encryptSecret')
      .mockResolvedValue({
        ok: true,
        value: { status: 'ok', variable: 'root_password', vaultId: 'prod' },
      } as never)
    render(<VaultPlaces />)
    const gap = await screen.findByTestId('vault-gap')
    expect(gap).toHaveTextContent('group_vars/db.yml:3')
    expect(gap).toHaveTextContent('root_password')
    await user.click(within(gap).getByTestId('vault-gap-encrypt'))
    expect(encrypt).toHaveBeenCalledWith({ path: 'group_vars/db.yml', line: 3, id: 'prod' })
    // Read again after the change.
    await waitFor(() => expect(window.playwerk.vault.overview).toHaveBeenCalledTimes(2))
  })

  it('asks to unlock first when no vault is unlocked, and says when the list is incomplete', async () => {
    const user = userEvent.setup()
    useVaultStore.setState({
      status: {
        storage: 'keychain',
        ids: [{ id: 'prod', unlocked: false, stored: false, declared: true, files: 1 }],
      },
    })
    answer({ ...overview, incomplete: true })
    render(<VaultPlaces />)
    const gap = await screen.findByTestId('vault-gap')
    expect(within(gap).getByTestId('vault-gap-encrypt')).toHaveTextContent('Erst entsperren')
    await user.click(within(gap).getByTestId('vault-gap-encrypt'))
    expect(useVaultStore.getState().ask).toHaveBeenCalledWith('prod')
    expect(screen.getByTestId('vault-incomplete')).toBeInTheDocument()
  })
})
