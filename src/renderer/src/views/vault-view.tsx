import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { KeyRound, Lock, LockOpen } from 'lucide-react'
import type { VaultIdStatus } from '@shared/vault'
import { Button } from '@renderer/components/ui/button'
import { VaultPlaces } from '@renderer/components/vault/vault-places'
import { useProjectStore } from '@renderer/stores/project-store'
import { useVaultStore } from '@renderer/stores/vault-store'

/** A vault ID as a card: its state, where its password is kept, what it covers, and what to do. */
function IdCard({
  entry,
  storage,
}: {
  entry: VaultIdStatus
  storage: 'keychain' | 'session-only'
}) {
  const { t } = useTranslation()
  const ask = useVaultStore((state) => state.ask)
  const lock = useVaultStore((state) => state.lock)
  const Icon = entry.unlocked ? LockOpen : Lock
  return (
    <li
      className="flex flex-col gap-2 rounded-lg border p-4"
      data-testid="vault-card"
      data-id={entry.id}
      data-unlocked={entry.unlocked}
    >
      <div className="flex items-center gap-3">
        <Icon className="size-5 shrink-0" aria-hidden />
        <h2 className="font-mono text-base" data-testid="vault-card-id">
          {entry.id}
        </h2>
        <span
          className={entry.unlocked ? 'pw-badge-success' : 'pw-badge-warning'}
          data-testid="vault-card-state"
        >
          {t(entry.unlocked ? 'vault.view.unlocked' : 'vault.view.locked')}
        </span>
        <span className="flex-1" />
        {entry.unlocked ? (
          <Button
            variant="outline"
            size="sm"
            onClick={() => void lock(entry.id)}
            data-testid="vault-card-lock"
          >
            {t('vault.view.lock')}
          </Button>
        ) : (
          <Button size="sm" onClick={() => ask(entry.id)} data-testid="vault-card-unlock">
            {t('vault.view.unlock')}
          </Button>
        )}
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
        <dt className="text-muted-foreground">{t('vault.view.password')}</dt>
        <dd data-testid="vault-card-storage">
          {entry.stored
            ? t('vault.view.inKeychain')
            : entry.unlocked
              ? storage === 'keychain'
                ? t('vault.view.sessionOnly')
                : t('vault.view.noKeychain')
              : '–'}
        </dd>
        <dt className="text-muted-foreground">{t('vault.view.files')}</dt>
        <dd data-testid="vault-card-files">{t('vault.view.filesCount', { count: entry.files })}</dd>
      </dl>
      {!entry.declared && entry.files > 0 && (
        <p className="text-sm text-warning" data-testid="vault-hint-undeclared">
          {t('vault.view.undeclared', { id: entry.id })}
        </p>
      )}
      {entry.declared && entry.files === 0 && (
        <p className="text-sm text-muted-foreground" data-testid="vault-hint-unused">
          {t('vault.view.unused', { id: entry.id })}
        </p>
      )}
    </li>
  )
}

/**
 * The Vault area (M7-01): the vault IDs of the project at a glance, whether each is unlocked,
 * where its password is kept, and how many encrypted files it covers; with unlock and lock.
 */
export function VaultView() {
  const { t } = useTranslation()
  const project = useProjectStore((state) => state.project)
  const status = useVaultStore((state) => state.status)
  const refresh = useVaultStore((state) => state.refresh)
  const lock = useVaultStore((state) => state.lock)

  useEffect(() => {
    if (project) void refresh()
  }, [project, refresh])

  const ids = status?.ids ?? []
  const anyUnlocked = ids.some((entry) => entry.unlocked)
  return (
    <section
      className="flex h-full flex-col gap-4 overflow-auto p-6"
      aria-label={t('nav.vault')}
      data-testid="vault-view"
    >
      <header className="flex items-center gap-3">
        <KeyRound className="size-6" aria-hidden />
        <h1 className="font-display text-2xl">{t('nav.vault')}</h1>
        <span className="flex-1" />
        <Button
          variant="outline"
          size="sm"
          disabled={!anyUnlocked}
          onClick={() => void lock()}
          data-testid="vault-lock-all"
        >
          {t('vault.view.lockAll')}
        </Button>
      </header>
      <p className="max-w-3xl text-sm text-muted-foreground">{t('vault.view.intro')}</p>
      {status?.storage === 'session-only' && (
        <p
          className="max-w-3xl rounded-md border border-warning p-3 text-sm"
          data-testid="vault-no-keychain"
        >
          {t('vault.view.noKeychainHint')}
        </p>
      )}
      {!project ? (
        <p className="text-sm text-muted-foreground">{t('vault.view.noProject')}</p>
      ) : ids.length === 0 ? (
        <p className="text-sm text-muted-foreground" data-testid="vault-empty">
          {t('vault.view.empty')}
        </p>
      ) : (
        <ul className="flex max-w-3xl flex-col gap-3" aria-label={t('vault.view.ids')}>
          {ids.map((entry) => (
            <IdCard key={entry.id} entry={entry} storage={status?.storage ?? 'keychain'} />
          ))}
        </ul>
      )}
      {project && <VaultPlaces />}
    </section>
  )
}
