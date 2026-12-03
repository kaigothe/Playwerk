import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { Lock, LockOpen } from 'lucide-react'
import { useProjectStore } from '@renderer/stores/project-store'
import { useVaultStore } from '@renderer/stores/vault-store'

/** One chip per vault ID in the status bar: click to unlock, or to lock again. */
export function VaultStatus() {
  const { t } = useTranslation()
  const project = useProjectStore((state) => state.project)
  const status = useVaultStore((state) => state.status)
  const refresh = useVaultStore((state) => state.refresh)
  const ask = useVaultStore((state) => state.ask)
  const lock = useVaultStore((state) => state.lock)
  const path = project?.path

  useEffect(() => {
    if (path) void refresh()
    else useVaultStore.getState().reset()
  }, [path, refresh])

  if (!project || !status || status.ids.length === 0) return null
  return (
    <span className="flex items-center gap-2" data-testid="status-vault">
      {status.ids.map(({ id, unlocked }) => {
        const Icon = unlocked ? LockOpen : Lock
        const label = t(unlocked ? 'vault.status.unlocked' : 'vault.status.locked', { id })
        return (
          <button
            key={id}
            type="button"
            onClick={() => (unlocked ? void lock(id) : ask(id))}
            title={t(unlocked ? 'vault.status.clickLock' : 'vault.status.clickUnlock', { id })}
            aria-label={label}
            data-testid={`vault-chip-${id}`}
            data-unlocked={unlocked}
            className="flex items-center gap-1 rounded-sm px-1 outline-none hover:bg-accent focus-visible:ring-[2px] focus-visible:ring-ring/60"
          >
            <Icon className="size-3.5" aria-hidden />
            {label}
          </button>
        )
      })}
    </span>
  )
}
