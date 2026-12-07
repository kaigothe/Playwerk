import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { CommitInfo } from '@shared/git'
import { Button } from '@renderer/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from '@renderer/components/ui/dialog'
import { cn } from '@renderer/lib/utils'
import { useExplorerStore } from '@renderer/stores/explorer-store'
import { useGitHistoryStore } from '@renderer/stores/git-history-store'
import { useGitStore } from '@renderer/stores/git-store'
import { DiffView } from './diff-view'
import { IdentityForm } from './identity-form'
import { openInEditor } from './open-in-editor'
import { relativeTime } from './relative-time'

function CommitRow({ commit }: { commit: CommitInfo }) {
  const { t, i18n } = useTranslation()
  const selected = useGitHistoryStore((state) => state.selected === commit.sha)
  const select = useGitHistoryStore((state) => state.select)
  const hasUpstream = useGitHistoryStore((state) => state.hasUpstream)
  const loadedAt = useGitHistoryStore((state) => state.loadedAt)
  const tags = commit.refs.filter((ref) => ref.startsWith('tag: ')).map((ref) => ref.slice(5))
  return (
    <li>
      <button
        type="button"
        onClick={() => void select(commit.sha)}
        data-testid="commit-row"
        data-sha={commit.sha}
        aria-current={selected || undefined}
        className={cn(
          'flex w-full flex-col gap-0.5 px-3 py-1.5 text-left text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50',
          selected ? 'bg-accent text-accent-foreground' : 'hover:bg-accent/40',
        )}
      >
        <span className="flex items-center gap-2">
          <span className="min-w-0 flex-1 truncate">{commit.subject}</span>
          {hasUpstream && commit.unpushed && (
            <span className="pw-badge-warning" data-testid="commit-unpushed">
              {t('gitView.history.unpushed')}
            </span>
          )}
          {tags.map((tag) => (
            <span key={tag} className="rounded bg-muted px-1.5 text-xs" data-testid="commit-tag">
              {tag}
            </span>
          ))}
        </span>
        <span className="text-xs text-muted-foreground">
          {commit.author} · {relativeTime(commit.date, loadedAt, i18n.language)}
        </span>
      </button>
    </li>
  )
}

function RevertDialog({
  commit,
  onClose,
}: {
  commit: CommitInfo | undefined
  onClose: () => void
}) {
  const { t } = useTranslation()
  const revert = useGitHistoryStore((state) => state.revert)
  const failure = useGitHistoryStore((state) => state.revertError)
  const clearFailure = useGitHistoryStore((state) => state.clearRevertError)
  const [busy, setBusy] = useState(false)
  return (
    <Dialog open={commit !== undefined} onOpenChange={(open) => !open && onClose()}>
      <DialogContent data-testid="revert-dialog">
        <DialogTitle className="font-display text-lg">
          {t('gitView.history.revertTitle')}
        </DialogTitle>
        <DialogDescription>
          {t('gitView.history.revertText', { subject: commit?.subject ?? '' })}
        </DialogDescription>
        {failure?.code === 'no-identity' && <IdentityForm onDone={clearFailure} />}
        {failure && failure.code !== 'no-identity' && (
          <p className="text-sm text-destructive" data-testid="revert-error">
            {failure.message}
          </p>
        )}
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            {t('explorer.dialog.cancel')}
          </Button>
          <Button
            disabled={busy || failure?.code === 'no-identity'}
            data-testid="revert-confirm"
            onClick={() => {
              if (!commit) return
              setBusy(true)
              void revert(commit.sha).then((ok) => {
                setBusy(false)
                if (ok) onClose()
              })
            }}
          >
            {t('gitView.history.revertAction')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function Details() {
  const { t } = useTranslation()
  const commit = useGitHistoryStore((state) =>
    state.commits.find((candidate) => candidate.sha === state.selected),
  )
  const details = useGitHistoryStore((state) => state.details)
  const file = useGitHistoryStore((state) => state.file)
  const diff = useGitHistoryStore((state) => state.diff)
  const runs = useGitHistoryStore((state) => state.runs)
  const selectFile = useGitHistoryStore((state) => state.selectFile)
  const clearRevertError = useGitHistoryStore((state) => state.clearRevertError)
  const mode = useGitStore((state) => state.diffMode)
  const dirty = useExplorerStore((state) => Object.keys(state.git?.files ?? {}).length > 0)
  const [reverting, setReverting] = useState<CommitInfo | undefined>()
  if (!commit) return <div className="flex-1" />
  const merge = commit.parents.length > 1

  return (
    <div className="flex min-w-0 flex-1 flex-col" data-testid="commit-details">
      <div className="flex flex-col gap-1 border-b px-4 py-3 text-sm">
        <h2 className="font-medium" data-testid="commit-subject">
          {commit.subject}
        </h2>
        {commit.body && (
          <p className="whitespace-pre-wrap text-muted-foreground" data-testid="commit-text">
            {commit.body}
          </p>
        )}
        <p className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <span>
            {commit.author} · {new Date(commit.date).toLocaleString()}
          </span>
          <button
            type="button"
            className="font-mono underline-offset-2 hover:underline"
            title={t('gitView.history.copySha')}
            data-testid="commit-sha"
            onClick={() => void navigator.clipboard.writeText(commit.sha).catch(() => undefined)}
          >
            {commit.sha.slice(0, 7)}
          </button>
          {details && (
            <span data-testid="commit-stats">
              {t('gitView.history.stats', { count: details.files.length })}{' '}
              <span className="text-success">+{details.additions}</span>{' '}
              <span className="text-destructive">−{details.deletions}</span>
            </span>
          )}
          <Button
            size="sm"
            variant="outline"
            className="ml-auto"
            disabled={merge || dirty}
            title={
              merge
                ? t('gitView.history.revertMerge')
                : dirty
                  ? t('gitView.history.revertDirty')
                  : undefined
            }
            onClick={() => setReverting(commit)}
            data-testid="commit-revert"
          >
            {t('gitView.history.revert')}
          </Button>
        </p>
        {runs.length > 0 && (
          <p className="text-xs text-muted-foreground" data-testid="commit-runs">
            {t('gitView.history.runs', { count: runs.length })}{' '}
            {runs
              .slice(0, 5)
              .map(
                (run) =>
                  `${run.playbook} (${t(`run.outcome.${run.outcome}`, { defaultValue: run.outcome })})`,
              )
              .join(', ')}
          </p>
        )}
      </div>
      <div className="flex min-h-0 flex-1">
        <ul className="w-56 shrink-0 overflow-auto border-r" data-testid="commit-files">
          {details?.files.map((entry) => (
            <li key={entry.path}>
              <button
                type="button"
                onClick={() => void selectFile(entry.path)}
                data-testid="commit-file"
                data-path={entry.path}
                aria-current={file === entry.path || undefined}
                className={cn(
                  'flex w-full items-center gap-2 px-3 py-1 text-left text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50',
                  file === entry.path ? 'bg-accent text-accent-foreground' : 'hover:bg-accent/40',
                )}
              >
                <span
                  className="min-w-0 flex-1 truncate"
                  title={entry.oldPath ? `${entry.oldPath} → ${entry.path}` : entry.path}
                >
                  {entry.path}
                </span>
                <span className="font-mono text-xs text-muted-foreground">
                  {entry.kind[0]!.toUpperCase()}
                </span>
              </button>
            </li>
          ))}
        </ul>
        <div className="min-w-0 flex-1 overflow-auto">
          {diff && file && (
            <DiffView diff={diff} mode={mode} onOpenInEditor={() => openInEditor(file)} />
          )}
        </div>
      </div>
      <RevertDialog
        commit={reverting}
        onClose={() => {
          clearRevertError()
          setReverting(undefined)
        }}
      />
    </div>
  )
}

/** The history of the current branch: a list that loads more as it is scrolled, and the commit's details. */
export function HistoryPanel() {
  const { t } = useTranslation()
  const commits = useGitHistoryStore((state) => state.commits)
  const hasMore = useGitHistoryStore((state) => state.hasMore)
  const loading = useGitHistoryStore((state) => state.loading)
  const text = useGitHistoryStore((state) => state.text)
  const author = useGitHistoryStore((state) => state.author)
  const load = useGitHistoryStore((state) => state.load)
  const loadMore = useGitHistoryStore((state) => state.loadMore)
  const setFilter = useGitHistoryStore((state) => state.setFilter)
  const status = useExplorerStore((state) => state.git)
  const sentinel = useRef<HTMLLIElement>(null)

  // A commit made, a pull or a branch switch changes Git's state: the list is read again.
  useEffect(() => {
    void load()
  }, [load, status])

  useEffect(() => {
    const node = sentinel.current
    if (!node || typeof IntersectionObserver === 'undefined') return
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) void loadMore()
    })
    observer.observe(node)
    return () => observer.disconnect()
  }, [loadMore, hasMore, commits.length])

  return (
    <div className="flex min-h-0 flex-1" data-testid="git-history">
      <div className="flex w-96 shrink-0 flex-col border-r">
        <div className="flex gap-2 border-b p-2">
          <input
            value={text}
            onChange={(event) => void setFilter({ text: event.target.value })}
            placeholder={t('gitView.history.filterText')}
            aria-label={t('gitView.history.filterText')}
            data-testid="history-filter-text"
            className="min-w-0 flex-1 rounded-md border bg-background px-2 py-1 text-sm"
          />
          <input
            value={author}
            onChange={(event) => void setFilter({ author: event.target.value })}
            placeholder={t('gitView.history.filterAuthor')}
            aria-label={t('gitView.history.filterAuthor')}
            data-testid="history-filter-author"
            className="w-28 rounded-md border bg-background px-2 py-1 text-sm"
          />
        </div>
        {commits.length === 0 && !loading ? (
          <p className="p-4 text-sm text-muted-foreground" data-testid="history-empty">
            {text || author ? t('gitView.history.noMatch') : t('gitView.history.none')}
          </p>
        ) : (
          <ul className="min-h-0 flex-1 overflow-auto" data-testid="history-list">
            {commits.map((commit) => (
              <CommitRow key={commit.sha} commit={commit} />
            ))}
            {hasMore && (
              <li ref={sentinel} className="p-2 text-center">
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => void loadMore()}
                  data-testid="history-more"
                >
                  {t('gitView.history.more')}
                </Button>
              </li>
            )}
          </ul>
        )}
      </div>
      <Details />
    </div>
  )
}
