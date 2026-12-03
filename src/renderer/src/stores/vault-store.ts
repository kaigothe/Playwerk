import { create } from 'zustand'
import type { DecryptValueResult, VaultStatus } from '@shared/vault'
import { unwrap } from '@renderer/lib/ipc'

interface VaultState {
  status: VaultStatus | undefined
  /** The ID whose unlock dialog is open. */
  unlocking: string | undefined
  /** What the last attempt said, for the dialog. */
  wrongPassword: boolean
  busy: boolean
  /** An inline value being shown: the decrypted text, or why it cannot be. */
  value: { state: 'loading' } | { state: 'done'; result: DecryptValueResult } | undefined
  /** A selection being encrypted; `apply` puts the YAML into the editor. */
  encrypting: { text: string; apply: (yaml: string) => void } | undefined

  refresh: () => Promise<void>
  /** Shows the unlock dialog for an ID. */
  ask: (id: string) => void
  cancel: () => void
  /** Tries the password. True when it was taken. */
  unlock: (id: string, password: string, remember: boolean) => Promise<boolean>
  lock: (id?: string) => Promise<void>
  /** Decrypts an inline value for display. */
  showValue: (ciphertext: string) => Promise<void>
  closeValue: () => void
  startEncrypt: (text: string, apply: (yaml: string) => void) => void
  cancelEncrypt: () => void
  /** Encrypts the text of the open dialog and hands the YAML to the editor. */
  encrypt: (id: string, name: string) => Promise<boolean>
  reset: () => void
}

/** Which vaults are unlocked, and the unlock dialog. The password never stays in the window. */
export const useVaultStore = create<VaultState>()((set, get) => ({
  status: undefined,
  unlocking: undefined,
  wrongPassword: false,
  busy: false,
  value: undefined,
  encrypting: undefined,

  async refresh() {
    try {
      set({ status: await unwrap(window.playwerk.vault.status()) })
    } catch (error) {
      console.error('Could not read the vault status', error)
    }
  },

  ask: (id) => set({ unlocking: id, wrongPassword: false }),
  cancel: () => set({ unlocking: undefined, wrongPassword: false }),

  async unlock(id, password, remember) {
    set({ busy: true, wrongPassword: false })
    try {
      const result = await unwrap(window.playwerk.vault.unlock({ id, password, remember }))
      if (result.status === 'wrong-password') {
        set({ busy: false, wrongPassword: true })
        return false
      }
      set({ busy: false, unlocking: undefined })
      await get().refresh()
      return true
    } catch (error) {
      console.error('Could not unlock', error)
      set({ busy: false })
      return false
    }
  },

  async lock(id) {
    try {
      set({ status: await unwrap(window.playwerk.vault.lock({ ...(id !== undefined && { id }) })) })
    } catch (error) {
      console.error('Could not lock', error)
    }
  },

  async showValue(ciphertext) {
    set({ value: { state: 'loading' } })
    try {
      const result = await unwrap(window.playwerk.vault.decryptValue({ ciphertext }))
      if (result.status === 'locked') {
        // Unlock first; the user asks again afterwards.
        set({ value: undefined, unlocking: result.id, wrongPassword: false })
        return
      }
      set({ value: { state: 'done', result } })
    } catch (error) {
      console.error('Could not decrypt the value', error)
      set({ value: { state: 'done', result: { status: 'invalid' } } })
    }
  },
  closeValue: () => set({ value: undefined }),
  startEncrypt: (text, apply) => set({ encrypting: { text, apply } }),
  cancelEncrypt: () => set({ encrypting: undefined }),

  async encrypt(id, name) {
    const dialog = get().encrypting
    if (!dialog) return false
    set({ busy: true })
    try {
      const { yaml } = await unwrap(
        window.playwerk.vault.encryptValue({ id, text: dialog.text, name }),
      )
      dialog.apply(yaml)
      set({ busy: false, encrypting: undefined })
      return true
    } catch (error) {
      console.error('Could not encrypt the value', error)
      set({ busy: false })
      return false
    }
  },

  reset: () =>
    set({
      value: undefined,
      encrypting: undefined,
      status: undefined,
      unlocking: undefined,
      wrongPassword: false,
    }),
}))
