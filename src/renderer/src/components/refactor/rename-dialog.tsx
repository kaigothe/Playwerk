import { useMemo, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { RENAME_KINDS, type RenameHit, type RenameNotice } from '@shared/refactor/types'
import { Button } from '@renderer/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from '@renderer/components/ui/dialog'
import { errorMessageKey } from '@renderer/lib/ipc'
import { useText } from '@renderer/settings/text'
import { useEditorStore } from '@renderer/stores/editor-store'
import { unsavedAmong, useRenameStore } from '@renderer/stores/rename-store'

const input =
  'rounded-md border bg-background px-3 text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50'
/** How many notices are listed before "and more". */
const NOTICE_LIMIT = 12

function Context({ hit }: { hit: RenameHit }) {
  const at = hit.column - 1
  return (
    <code className="truncate font-mono text-xs">
      {hit.context.slice(0, at).trimStart()}
      <mark className="rounded-sm bg-primary/25 px-0.5 text-foreground">
        {hit.context.slice(at, at + hit.length)}
      </mark>
      {hit.context.slice(at + hit.length)}
    </code>
  )
}

function Notices({ notices }: { notices: RenameNotice[] }) {
  const text = useText()
  const unique = useMemo(() => {
    const seen = new Set<string>()
    return notices.filter((notice) => {
      const key = `${notice.code}|${notice.path ?? ''}|${notice.line ?? ''}`
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
  }, [notices])
  if (unique.length === 0) return null
  return (
    <div
      className="flex flex-col gap-1 rounded-md border border-warning/40 bg-warning/10 p-2 text-xs"
      data-testid="rename-notices"
    >
      <p className="font-medium">{text('refactor.notices')}</p>
      <ul className="flex flex-col gap-0.5">
        {unique.slice(0, NOTICE_LIMIT).map((notice, index) => (
          <li key={index}>
            {text(`refactor.notice.${notice.code}`, {
              path: notice.path ?? '',
              line: notice.line ?? '',
              detail: notice.detail ?? '',
            })}
          </li>
        ))}
        {unique.length > NOTICE_LIMIT && (
          <li>{text('refactor.noticeMore', { count: unique.length - NOTICE_LIMIT })}</li>
        )}
      </ul>
    </div>
  )
}

function Preview() {
  const { t } = useTranslation()
  const text = useText()
  const plan = useRenameStore((state) => state.plan)
  const excluded = useRenameStore((state) => state.excluded)
  const toggle = useRenameStore((state) => state.toggle)
  const toggleFile = useRenameStore((state) => state.toggleFile)
  const files = useMemo(() => {
    const map = new Map<string, RenameHit[]>()
    for (const hit of plan?.hits ?? []) map.set(hit.path, [...(map.get(hit.path) ?? []), hit])
    return [...map]
  }, [plan])
  if (!plan) return null
  if (plan.error) {
    return (
      <p className="text-sm text-destructive" role="alert" data-testid="rename-problem">
        {text(`refactor.problem.${plan.error}`)}
      </p>
    )
  }
  return (
    <div className="flex min-h-0 flex-col gap-2" data-testid="rename-preview">
      <p className="text-sm" data-testid="rename-summary">
        {plan.hits.length === 0
          ? t('refactor.nothing')
          : t('refactor.summary', {
              places: plan.hits.length - excluded.size,
              all: plan.hits.length,
              files: files.length,
            })}
      </p>
      {plan.incomplete && <p className="text-xs text-warning">{t('refactor.incomplete')}</p>}
      <Notices notices={plan.notices} />
      <ul className="min-h-0 flex-1 overflow-y-auto rounded-md border text-sm">
        {files.map(([path, hits]) => {
          const on = hits.filter((hit) => !excluded.has(hit.id)).length
          return (
            <li key={path} className="border-b last:border-b-0">
              <label className="flex items-center gap-2 bg-muted/50 px-2 py-1 font-medium">
                <input
                  type="checkbox"
                  checked={on === hits.length}
                  ref={(box) => {
                    if (box) box.indeterminate = on > 0 && on < hits.length
                  }}
                  onChange={(event) => toggleFile(path, event.target.checked)}
                  aria-label={t('refactor.file', { path })}
                />
                <span className="truncate">{path}</span>
                <span className="ml-auto text-xs font-normal text-muted-foreground">
                  {on}/{hits.length}
                </span>
              </label>
              <ul>
                {hits.map((hit) => (
                  <li key={hit.id}>
                    <label
                      className="flex items-center gap-2 px-2 py-0.5 hover:bg-accent/40"
                      data-testid="rename-hit"
                    >
                      <input
                        type="checkbox"
                        checked={!excluded.has(hit.id)}
                        onChange={() => toggle(hit.id)}
                        aria-label={t('refactor.place', { path, line: hit.line })}
                      />
                      <span className="w-12 shrink-0 text-right text-xs text-muted-foreground">
                        {hit.line}:{hit.column}
                      </span>
                      <span className="w-24 shrink-0 rounded bg-secondary px-1.5 text-center text-[11px] text-secondary-foreground">
                        {text(`refactor.role.${hit.role}`)}
                      </span>
                      <Context hit={hit} />
                    </label>
                  </li>
                ))}
              </ul>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

function RenameForm() {
  const { t } = useTranslation()
  const text = useText()
  const draft = useRenameStore((state) => state.draft)!
  const to = useRenameStore((state) => state.to)
  const phase = useRenameStore((state) => state.phase)
  const plan = useRenameStore((state) => state.plan)
  const excluded = useRenameStore((state) => state.excluded)
  const error = useRenameStore((state) => state.error)
  const mergeConfirmed = useRenameStore((state) => state.mergeConfirmed)
  const done = useRenameStore((state) => state.done)
  const { setTo, setFrom, setKind, preview, apply, undo, close, toggleMerge } =
    useRenameStore.getState()
  // Subscribes: the check below must run again when a file is saved.
  useEditorStore((state) => state.tabs)

  const places = plan ? plan.hits.length - excluded.size : 0
  const unsaved = plan ? unsavedAmong(plan.hits.map((hit) => hit.path)) : []
  const conflict = plan?.conflicts[0]
  const ready =
    phase === 'preview' &&
    !!plan &&
    !plan.error &&
    places > 0 &&
    unsaved.length === 0 &&
    (!conflict || mergeConfirmed)

  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (phase === 'edit' && to.trim() !== '' && draft.from !== '') void preview()
    else if (ready) void apply()
  }

  const saveAll = async () => {
    const tabs = useEditorStore.getState().tabs.filter((tab) => unsaved.includes(tab.path))
    for (const tab of tabs) await useEditorStore.getState().save(tab.id)
    await preview()
  }

  if (phase === 'done' || phase === 'undone') {
    return (
      <DialogContent data-testid="rename-dialog" className="max-w-lg">
        <DialogTitle className="font-display text-lg">{t('refactor.title')}</DialogTitle>
        <DialogDescription data-testid="rename-result">
          {phase === 'done' && done
            ? t('refactor.done', { places: done.places, files: done.files, from: draft.from, to })
            : t('refactor.undone')}
        </DialogDescription>
        {error && (
          <p className="text-sm text-destructive" role="alert">
            {t(errorMessageKey(error))}
          </p>
        )}
        <DialogFooter>
          {phase === 'done' && (
            <Button variant="outline" onClick={() => void undo()} data-testid="rename-undo">
              {t('refactor.undo')}
            </Button>
          )}
          <Button onClick={close} data-testid="rename-close">
            {t('refactor.close')}
          </Button>
        </DialogFooter>
      </DialogContent>
    )
  }

  return (
    <DialogContent data-testid="rename-dialog" className="max-w-3xl">
      <DialogTitle className="font-display text-lg">{t('refactor.title')}</DialogTitle>
      <DialogDescription className="text-xs">{t('refactor.hint')}</DialogDescription>
      <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col gap-3">
        <div className="flex flex-wrap items-end gap-3">
          <label className="flex flex-col gap-1 text-sm">
            {t('refactor.kind')}
            <select
              value={draft.kind}
              onChange={(event) => setKind(event.target.value as (typeof RENAME_KINDS)[number])}
              className={`h-9 ${input}`}
              data-testid="rename-kind"
            >
              {RENAME_KINDS.map((kind) => (
                <option key={kind} value={kind}>
                  {text(`refactor.kinds.${kind}`)}
                </option>
              ))}
            </select>
          </label>
          <label className="flex min-w-40 flex-1 flex-col gap-1 text-sm">
            {t('refactor.from')}
            <input
              value={draft.from}
              onChange={(event) => setFrom(event.target.value)}
              autoFocus={draft.from === ''}
              className={`h-9 font-mono ${input}`}
              data-testid="rename-from"
              spellCheck={false}
            />
          </label>
          <label className="flex min-w-48 flex-1 flex-col gap-1 text-sm">
            {t('refactor.to')}
            <input
              autoFocus={draft.from !== ''}
              value={to}
              onChange={(event) => setTo(event.target.value)}
              onFocus={(event) => event.target.select()}
              className={`h-9 font-mono ${input}`}
              data-testid="rename-to"
              spellCheck={false}
            />
          </label>
          <Button
            type="submit"
            variant="outline"
            disabled={to.trim() === '' || draft.from === '' || phase === 'planning'}
            className={phase === 'edit' ? '' : 'hidden'}
            data-testid="rename-preview-button"
          >
            {t('refactor.preview')}
          </Button>
        </div>
        {phase === 'planning' && (
          <p className="text-sm text-muted-foreground">{t('refactor.planning')}</p>
        )}
        {error && (
          <p className="text-sm text-destructive" role="alert">
            {t(errorMessageKey(error))}
          </p>
        )}
        {(phase === 'preview' || phase === 'applying') && <Preview />}
        {conflict && plan && !plan.error && (
          <label
            className="flex items-start gap-2 rounded-md border border-destructive/50 bg-destructive/10 p-2 text-sm"
            data-testid="rename-conflict"
          >
            <input
              type="checkbox"
              checked={mergeConfirmed}
              onChange={toggleMerge}
              className="mt-1"
            />
            <span>
              {text(`refactor.conflict.${conflict.code}`, {
                name: plan.to,
                count: conflict.count,
                files: conflict.files,
              })}
            </span>
          </label>
        )}
        {unsaved.length > 0 && (
          <div
            className="flex flex-wrap items-center gap-2 rounded-md border border-warning/40 bg-warning/10 p-2 text-sm"
            data-testid="rename-unsaved"
          >
            <span className="min-w-0 flex-1">
              {t('refactor.unsaved', { files: unsaved.join(', ') })}
            </span>
            <Button size="sm" variant="outline" onClick={() => void saveAll()}>
              {t('refactor.saveAll')}
            </Button>
          </div>
        )}
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={close} data-testid="rename-cancel">
            {t('refactor.cancel')}
          </Button>
          <Button type="submit" disabled={!ready} data-testid="rename-apply">
            {t('refactor.apply', { count: places })}
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  )
}

/** The dialog of "rename in the whole project" (F2 in the editor). */
export function RenameDialog() {
  const open = useRenameStore((state) => state.draft !== undefined)
  const close = useRenameStore((state) => state.close)
  return (
    <Dialog open={open} onOpenChange={(next) => !next && close()}>
      {open && <RenameForm />}
    </Dialog>
  )
}
