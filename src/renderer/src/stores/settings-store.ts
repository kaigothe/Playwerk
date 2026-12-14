import { create } from 'zustand'
import type { IpcErrorCode } from '@shared/ipc/contract'
import type { UserSettings } from '@shared/project'
import { IpcCallError, unwrap } from '@renderer/lib/ipc'

type Patch = {
  theme?: UserSettings['theme']
  language?: UserSettings['language']
  /** null removes the custom Ansible folder. */
  ansibleBinDir?: string | null
  trimTrailingWhitespace?: boolean
  renderDocBlocks?: boolean
  autoSave?: UserSettings['autoSave']
  autoSaveDelayMs?: number
  runInTray?: boolean
  autostart?: boolean
  monitorAlerts?: boolean
  monitorLimits?: UserSettings['monitorLimits']
  recordingRetentionDays?: number
  runHistoryDays?: number
  aiSearch?: boolean
  gitAutoFetch?: boolean
  learnMode?: boolean
  explorerWidth?: number
}

interface SettingsState {
  settings: UserSettings | undefined
  error: IpcErrorCode | undefined
  load: () => Promise<UserSettings | undefined>
  /** Saves; returns true when the main process accepted it. */
  update: (patch: Patch) => Promise<boolean>
  clearError: () => void
}

export const useSettingsStore = create<SettingsState>()((set) => ({
  settings: undefined,
  error: undefined,

  async load() {
    try {
      const settings = await unwrap(window.playwerk.settings.get())
      set({ settings, error: undefined })
      return settings
    } catch (error) {
      console.error('Could not read the settings', error)
      return undefined
    }
  },

  async update(patch) {
    try {
      set({ settings: await unwrap(window.playwerk.settings.update(patch)), error: undefined })
      return true
    } catch (error) {
      set({ error: error instanceof IpcCallError ? error.code : 'internal' })
      return false
    }
  },

  clearError: () => set({ error: undefined }),
}))
