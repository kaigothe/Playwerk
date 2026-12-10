import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { VaultStatus } from '@shared/vault'
import { useProjectStore } from '@renderer/stores/project-store'
import { useVaultStore } from '@renderer/stores/vault-store'
import { VaultView } from './vault-view'

const status: VaultStatus = {
  storage: 'keychain',
  ids: [
    { id: 'prod', unlocked: true, stored: true, declared: true, files: 3 },
    { id: 'dev', unlocked: false, stored: false, declared: true, files: 0 },
    { id: 'stray', unlocked: false, stored: false, declared: false, files: 1 },
  ],
}

beforeEach(() => {
  useProjectStore.setState({
    project: { path: '/p', name: 'p' } as never,
  })
  useVaultStore.setState({
    status,
    refresh: vi.fn(() => Promise.resolve()),
    ask: vi.fn(),
    lock: vi.fn(() => Promise.resolve()),
  })
})

const card = (id: string) =>
  screen.getAllByTestId('vault-card').find((entry) => entry.getAttribute('data-id') === id)!

describe('the Vault area', () => {
  it('shows each vault ID with its state, where its password is kept and how many files it covers', () => {
    render(<VaultView />)
    expect(within(card('prod')).getByTestId('vault-card-state')).toHaveTextContent('entsperrt')
    expect(within(card('prod')).getByTestId('vault-card-storage')).toHaveTextContent(
      'Schlüsselbund',
    )
    expect(within(card('prod')).getByTestId('vault-card-files')).toHaveTextContent('3 Dateien')
    expect(within(card('dev')).getByTestId('vault-card-state')).toHaveTextContent('gesperrt')
    expect(within(card('stray')).getByTestId('vault-card-files')).toHaveTextContent('1 Datei')
  })

  it('warns about an ID that files use but nothing names, and about one no file uses', () => {
    render(<VaultView />)
    expect(within(card('stray')).getByTestId('vault-hint-undeclared')).toBeInTheDocument()
    expect(within(card('dev')).getByTestId('vault-hint-unused')).toBeInTheDocument()
    expect(within(card('prod')).queryByTestId('vault-hint-undeclared')).toBeNull()
  })

  it('unlocks a locked ID, locks an unlocked one, and locks all', async () => {
    const user = userEvent.setup()
    render(<VaultView />)
    await user.click(within(card('dev')).getByTestId('vault-card-unlock'))
    expect(useVaultStore.getState().ask).toHaveBeenCalledWith('dev')
    await user.click(within(card('prod')).getByTestId('vault-card-lock'))
    expect(useVaultStore.getState().lock).toHaveBeenCalledWith('prod')
    await user.click(screen.getByTestId('vault-lock-all'))
    expect(useVaultStore.getState().lock).toHaveBeenCalledWith()
  })

  it('says what is missing: no project, no ID, no keychain', () => {
    useVaultStore.setState({ status: { storage: 'session-only', ids: [] } })
    render(<VaultView />)
    expect(screen.getByTestId('vault-empty')).toBeInTheDocument()
    expect(screen.getByTestId('vault-no-keychain')).toBeInTheDocument()
    expect(screen.getByTestId('vault-lock-all')).toBeDisabled()
  })
})
