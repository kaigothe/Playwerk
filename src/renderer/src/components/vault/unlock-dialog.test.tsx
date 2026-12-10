import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useVaultStore } from '@renderer/stores/vault-store'
import { UnlockDialog } from './unlock-dialog'
import { VaultStatus } from './vault-status'
import { useProjectStore } from '@renderer/stores/project-store'

beforeEach(() => {
  useVaultStore.setState({
    status: {
      ids: [{ id: 'dev', unlocked: false, stored: false, declared: false, files: 0 }],
      storage: 'keychain',
    },
    unlocking: undefined,
    wrongPassword: false,
    busy: false,
  })
})

describe('UnlockDialog', () => {
  it('sends the password with the choice to remember it, and closes when it fits', async () => {
    const unlock = vi
      .spyOn(window.playwerk.vault, 'unlock')
      .mockResolvedValue({ ok: true, value: { status: 'verified' } })
    useVaultStore.getState().ask('dev')
    render(<UnlockDialog />)
    await userEvent.type(screen.getByTestId('vault-password'), 'geheim')
    await userEvent.click(screen.getByTestId('vault-submit'))
    expect(unlock).toHaveBeenCalledWith({ id: 'dev', password: 'geheim', remember: true })
    await vi.waitFor(() => expect(useVaultStore.getState().unlocking).toBeUndefined())
  })

  it('stays open and says so when the password is wrong', async () => {
    vi.spyOn(window.playwerk.vault, 'unlock').mockResolvedValue({
      ok: true,
      value: { status: 'wrong-password' },
    })
    useVaultStore.getState().ask('dev')
    render(<UnlockDialog />)
    await userEvent.type(screen.getByTestId('vault-password'), 'falsch{Enter}')
    expect(await screen.findByTestId('vault-wrong')).toBeTruthy()
    expect(useVaultStore.getState().unlocking).toBe('dev')
  })

  it('offers no "remember" where the system has no safe storage', () => {
    useVaultStore.setState({
      status: { ids: [], storage: 'session-only' },
      unlocking: 'dev',
    })
    render(<UnlockDialog />)
    expect(screen.queryByTestId('vault-remember')).toBeNull()
    expect(screen.getByTestId('vault-session-only')).toBeTruthy()
  })

  it('does not unlock with an empty password', async () => {
    const unlock = vi.spyOn(window.playwerk.vault, 'unlock')
    useVaultStore.getState().ask('dev')
    render(<UnlockDialog />)
    expect((screen.getByTestId('vault-submit') as HTMLButtonElement).disabled).toBe(true)
    expect(unlock).not.toHaveBeenCalled()
  })
})

describe('VaultStatus', () => {
  it('shows a chip per ID; a click unlocks a locked one and locks an unlocked one', async () => {
    useProjectStore.setState({
      project: { path: '/p', name: 'p' } as never,
    })
    vi.spyOn(window.playwerk.vault, 'status').mockResolvedValue({
      ok: true,
      value: {
        ids: [{ id: 'dev', unlocked: false, stored: false, declared: false, files: 0 }],
        storage: 'keychain',
      },
    })
    const lock = vi
      .spyOn(window.playwerk.vault, 'lock')
      .mockResolvedValue({ ok: true, value: { ids: [], storage: 'keychain' } })
    render(<VaultStatus />)
    const chip = await screen.findByTestId('vault-chip-dev')
    expect(chip.getAttribute('data-unlocked')).toBe('false')
    await userEvent.click(chip)
    expect(useVaultStore.getState().unlocking).toBe('dev')

    useVaultStore.setState({
      status: {
        ids: [{ id: 'dev', unlocked: true, stored: false, declared: false, files: 0 }],
        storage: 'keychain',
      },
    })
    await userEvent.click(await screen.findByTestId('vault-chip-dev'))
    expect(lock).toHaveBeenCalledWith({ id: 'dev' })
  })
})
