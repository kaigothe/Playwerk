import { useEffect } from 'react'
import { useExplorerStore } from '@renderer/stores/explorer-store'
import { useGitSyncStore } from '@renderer/stores/git-sync-store'
import { useSettingsStore } from '@renderer/stores/settings-store'

export const AUTO_FETCH_MS = 15 * 60_000

/**
 * Fetches the remote of the open project every 15 minutes while the window is visible (M6-09.1);
 * can be switched off in the settings. Only repositories with an upstream; errors stay quiet,
 * because nobody asked for this fetch.
 */
export function useGitAutoFetch(): void {
  const enabled = useSettingsStore((state) => state.settings?.gitAutoFetch !== false)
  const hasUpstream = useExplorerStore((state) => Boolean(state.git?.upstream))
  useEffect(() => {
    if (!enabled || !hasUpstream) return
    const id = setInterval(() => {
      if (document.visibilityState === 'visible') {
        void useGitSyncStore.getState().run('fetch', { silent: true })
      }
    }, AUTO_FETCH_MS)
    return () => clearInterval(id)
  }, [enabled, hasUpstream])
}
