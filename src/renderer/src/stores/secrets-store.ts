import { create } from 'zustand'
import type { EncryptSecretResult, HookStatus } from '@shared/check'
import type { SecretFinding } from '@shared/secrets/scan'
import { unwrap } from '@renderer/lib/ipc'
import { useVaultStore } from './vault-store'

interface SecretsState {
  findings: SecretFinding[]
  excepted: number
  problems: Array<{ line: number; message: string }>
  incomplete: boolean
  /** The whole project was scanned at least once. */
  ran: boolean
  running: boolean
  failed: boolean
  /** What the last quick action said. */
  lastAction: { path: string; line: number; result: EncryptSecretResult } | undefined
  forProject: string | undefined
  /** The Git hook for secrets: whether it is installed. */
  hook: HookStatus | undefined
  hookBusy: boolean
  hookFailed: boolean

  loadHook: () => Promise<void>
  installHook: () => Promise<void>
  removeHook: () => Promise<void>
  begin: (project: string) => void
  scanProject: () => Promise<void>
  /** A file was saved: its findings are looked at again. */
  scanFile: (path: string) => Promise<void>
  encrypt: (finding: SecretFinding) => Promise<void>
  ignore: (finding: SecretFinding, reason: string) => Promise<boolean>
  reset: () => void
}

const initial = {
  findings: [] as SecretFinding[],
  excepted: 0,
  problems: [] as Array<{ line: number; message: string }>,
  incomplete: false,
  ran: false,
  running: false,
  failed: false,
  lastAction: undefined,
  forProject: undefined,
  hook: undefined,
  hookBusy: false,
  hookFailed: false,
}

export const useSecretsStore = create<SecretsState>()((set, get) => ({
  ...initial,

  async loadHook() {
    try {
      set({ hook: await unwrap(window.playwerk.check.hookStatus()) })
    } catch (error) {
      console.error('Could not read the state of the Git hook', error)
    }
  },

  async installHook() {
    set({ hookBusy: true, hookFailed: false })
    try {
      const result = await unwrap(window.playwerk.check.installHook())
      set({ hookFailed: result.status === 'failed' })
    } catch (error) {
      console.error('Could not install the Git hook', error)
      set({ hookFailed: true })
    }
    set({ hookBusy: false })
    await get().loadHook()
  },

  async removeHook() {
    set({ hookBusy: true, hookFailed: false })
    try {
      const result = await unwrap(window.playwerk.check.removeHook())
      set({ hookFailed: result.status === 'failed' })
    } catch (error) {
      console.error('Could not remove the Git hook', error)
      set({ hookFailed: true })
    }
    set({ hookBusy: false })
    await get().loadHook()
  },

  begin(project) {
    if (get().forProject !== project) set({ ...initial, forProject: project })
  },

  async scanProject() {
    if (get().running) return
    set({ running: true, failed: false })
    try {
      const result = await unwrap(window.playwerk.check.secrets({}))
      if (result.status !== 'ok') {
        set({ running: false, failed: true })
        return
      }
      set({
        running: false,
        ran: true,
        findings: result.findings,
        excepted: result.excepted,
        problems: result.problems,
        incomplete: result.incomplete,
      })
    } catch (error) {
      console.error('The secret scan could not be run', error)
      set({ running: false, failed: true })
    }
  },

  async scanFile(path) {
    // Before the first scan of the project there is no list to keep up to date.
    if (!get().ran) return
    try {
      const result = await unwrap(window.playwerk.check.secrets({ path }))
      if (result.status !== 'ok') return
      set((state) => ({
        findings: [
          ...state.findings.filter((finding) => finding.path !== path),
          ...result.findings,
        ].sort((a, b) => a.path.localeCompare(b.path) || a.line - b.line),
      }))
    } catch (error) {
      console.warn('Could not scan', path, error)
    }
  },

  async encrypt(finding) {
    try {
      const result = await unwrap(
        window.playwerk.check.encryptSecret({ path: finding.path, line: finding.line }),
      )
      set({ lastAction: { path: finding.path, line: finding.line, result } })
      if (result.status === 'locked') useVaultStore.getState().ask(result.id)
      if (result.status === 'ok' || result.status === 'changed') await get().scanFile(finding.path)
    } catch (error) {
      console.error('Could not encrypt the value', error)
      set({
        lastAction: {
          path: finding.path,
          line: finding.line,
          result: { status: 'failed', message: 'failed' },
        },
      })
    }
  },

  async ignore(finding, reason) {
    try {
      await unwrap(
        window.playwerk.check.ignoreSecret({ path: finding.path, rule: finding.rule, reason }),
      )
      await get().scanProject()
      return true
    } catch (error) {
      console.error('Could not add the exception', error)
      return false
    }
  },

  reset: () => set({ ...initial }),
}))
