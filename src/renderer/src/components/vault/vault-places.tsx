import { useCallback, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FileLock2, RefreshCw } from 'lucide-react'
import type { VaultGapEntry, VaultOverview } from '@shared/vault'
import { Button } from '@renderer/components/ui/button'
import { unwrap } from '@renderer/lib/ipc'
import { useEditorStore } from '@renderer/stores/editor-store'
import { useNavigationStore } from '@renderer/stores/navigation-store'
import { useVaultStore } from '@renderer/stores/vault-store'

type Kind = 'all' | 'file' | 'value'

/** Opens a file of the project in the editor, at a line when there is one. */
function openAt(path: string, line?: number): void {
  void useEditorStore.getState().openFile(path, line === undefined ? undefined : { line })
  useNavigationStore.getState().setSection('editor')
}

interface Place {
  kind: 'file' | 'value'
  id: string
  line?: number
  name?: string
}

/** A secret that stands in plain text, with the way to encrypt it. */
function Gap({
  gap,
  unlocked,
  onDone,
}: {
  gap: VaultGapEntry
  unlocked: string[]
  onDone: () => void
}) {
  const { t } = useTranslation()
  const ask = useVaultStore((state) => state.ask)
  const ids = useVaultStore((state) => state.status?.ids ?? [])
  const [id, setId] = useState<string | undefined>()
  const [message, setMessage] = useState<string | undefined>()
  const chosen = id && unlocked.includes(id) ? id : unlocked[0]
  const encrypt = async () => {
    setMessage(undefined)
    try {
      const result = await unwrap(
        window.playwerk.check.encryptSecret({
          path: gap.path,
          line: gap.line,
          ...(chosen !== undefined && { id: chosen }),
        }),
      )
      if (result.status === 'ok') onDone()
      else if (result.status === 'locked') ask(result.id)
      else if (result.status === 'changed') {
        setMessage(t('vault.places.changed'))
        onDone()
      } else if (result.status === 'conflict') setMessage(t('vault.places.conflict'))
      else setMessage(result.message)
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error))
    }
  }
  return (
    <li className="flex flex-col gap-1 py-1.5 text-sm" data-testid="vault-gap" data-path={gap.path}>
      <div className="flex items-center gap-2">
        <button
          type="button"
          className="min-w-0 flex-1 truncate text-left font-mono text-xs hover:underline"
          onClick={() => openAt(gap.path, gap.line)}
          data-testid="vault-gap-open"
        >
          {gap.path}:{gap.line}
        </button>
        <span className="font-mono text-xs text-muted-foreground">{gap.variable}</span>
        {unlocked.length > 1 && (
          <select
            value={chosen}
            onChange={(event) => setId(event.target.value)}
            aria-label={t('vault.places.withId')}
            className="rounded-md border bg-background px-1 py-0.5 text-xs"
            data-testid="vault-gap-id"
          >
            {unlocked.map((each) => (
              <option key={each} value={each}>
                {each}
              </option>
            ))}
          </select>
        )}
        <Button
          size="sm"
          variant="outline"
          onClick={() => (chosen === undefined ? ask(ids[0]?.id ?? 'default') : void encrypt())}
          data-testid="vault-gap-encrypt"
        >
          {chosen === undefined ? t('vault.places.unlockFirst') : t('vault.places.encrypt')}
        </Button>
      </div>
      {message && (
        <p className="text-xs text-destructive" role="alert" data-testid="vault-gap-message">
          {message}
        </p>
      )}
    </li>
  )
}

/**
 * Where the project keeps things encrypted, by file, and where a secret stands in plain text
 * (M7-02). Names and places only: no value is ever shown here.
 */
export function VaultPlaces() {
  const { t } = useTranslation()
  const [overview, setOverview] = useState<VaultOverview | undefined>()
  const [failed, setFailed] = useState(false)
  const [filterId, setFilterId] = useState('')
  const [kind, setKind] = useState<Kind>('all')
  const statusIds = useVaultStore((state) => state.status?.ids ?? [])
  const unlocked = statusIds.filter((entry) => entry.unlocked).map((entry) => entry.id)

  // Another number reads the project again (the button, a finished action).
  const [round, setRound] = useState(0)
  const load = useCallback(() => setRound((count) => count + 1), [])
  useEffect(() => {
    let current = true
    unwrap(window.playwerk.vault.overview()).then(
      (found) => {
        if (!current) return
        setOverview(found)
        setFailed(false)
      },
      () => current && setFailed(true),
    )
    return () => {
      current = false
    }
  }, [round])

  const ids = useMemo(
    () => [
      ...new Set([
        ...(overview?.files.map((file) => file.id) ?? []),
        ...(overview?.values.map((value) => value.id) ?? []),
      ]),
    ],
    [overview],
  )
  const groups = useMemo(() => {
    const byPath = new Map<string, Place[]>()
    const add = (path: string, place: Place) => {
      if (filterId !== '' && place.id !== filterId) return
      if (kind !== 'all' && place.kind !== kind) return
      byPath.set(path, [...(byPath.get(path) ?? []), place])
    }
    for (const file of overview?.files ?? []) add(file.path, { kind: 'file', id: file.id })
    for (const value of overview?.values ?? []) {
      add(value.path, {
        kind: 'value',
        id: value.id,
        line: value.line,
        ...(value.name !== undefined && { name: value.name }),
      })
    }
    return [...byPath].sort(([a], [b]) => a.localeCompare(b))
  }, [overview, filterId, kind])

  return (
    <section
      className="flex max-w-3xl flex-col gap-3"
      aria-label={t('vault.places.title')}
      data-testid="vault-places"
    >
      <header className="flex flex-wrap items-center gap-3">
        <FileLock2 className="size-5" aria-hidden />
        <h2 className="font-display text-lg">{t('vault.places.title')}</h2>
        <span className="flex-1" />
        <select
          value={filterId}
          onChange={(event) => setFilterId(event.target.value)}
          aria-label={t('vault.places.filterId')}
          className="rounded-md border bg-background px-2 py-1 text-sm"
          data-testid="vault-filter-id"
        >
          <option value="">{t('vault.places.allIds')}</option>
          {ids.map((id) => (
            <option key={id} value={id}>
              {id}
            </option>
          ))}
        </select>
        <select
          value={kind}
          onChange={(event) => setKind(event.target.value as Kind)}
          aria-label={t('vault.places.filterKind')}
          className="rounded-md border bg-background px-2 py-1 text-sm"
          data-testid="vault-filter-kind"
        >
          <option value="all">{t('vault.places.allKinds')}</option>
          <option value="file">{t('vault.places.kindFile')}</option>
          <option value="value">{t('vault.places.kindValue')}</option>
        </select>
        <Button
          size="sm"
          variant="ghost"
          onClick={load}
          aria-label={t('vault.places.refresh')}
          data-testid="vault-refresh"
        >
          <RefreshCw aria-hidden />
        </Button>
      </header>
      {failed && <p className="text-sm text-destructive">{t('vault.places.failed')}</p>}
      {overview?.incomplete && (
        <p className="text-sm text-warning" data-testid="vault-incomplete">
          {t('vault.places.incomplete')}
        </p>
      )}
      {overview && groups.length === 0 && (
        <p className="text-sm text-muted-foreground" data-testid="vault-places-empty">
          {t('vault.places.none')}
        </p>
      )}
      <ul className="flex flex-col divide-y rounded-lg border" data-testid="vault-place-list">
        {groups.map(([path, places]) => (
          <li
            key={path}
            className="flex flex-col gap-1 p-3"
            data-testid="vault-place"
            data-path={path}
          >
            <button
              type="button"
              className="self-start truncate font-mono text-sm hover:underline"
              onClick={() => openAt(path)}
              data-testid="vault-place-open"
            >
              {path}
            </button>
            <ul className="flex flex-col gap-0.5 pl-3 text-xs text-muted-foreground">
              {places.map((place, index) => (
                <li key={index} data-testid="vault-place-entry" data-kind={place.kind}>
                  {place.kind === 'file' ? (
                    t('vault.places.wholeFile', { id: place.id })
                  ) : (
                    <button
                      type="button"
                      className="hover:underline"
                      onClick={() => openAt(path, place.line)}
                    >
                      {t('vault.places.value', {
                        line: place.line,
                        name: place.name ?? '–',
                        id: place.id,
                      })}
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>

      {overview && overview.gaps.length > 0 && (
        <div className="flex flex-col gap-1" data-testid="vault-gaps">
          <h3 className="pt-2 font-display text-base">{t('vault.places.gapsTitle')}</h3>
          <p className="text-sm text-muted-foreground">{t('vault.places.gapsHint')}</p>
          <ul className="divide-y rounded-lg border px-3">
            {overview.gaps.map((gap) => (
              <Gap key={`${gap.path}:${gap.line}`} gap={gap} unlocked={unlocked} onDone={load} />
            ))}
          </ul>
        </div>
      )}
    </section>
  )
}
