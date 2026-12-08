import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AlertTriangle, GitBranch, GitMerge, Lock } from 'lucide-react'
import { Button } from '@renderer/components/ui/button'
import { Busy } from '@renderer/components/ui/spinner'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from '@renderer/components/ui/dialog'
import { BranchMenu } from '@renderer/components/git/branch-menu'
import { CommitBox } from '@renderer/components/git/commit-box'
import { ChangeList } from '@renderer/components/git/change-list'
import { HistoryPanel } from '@renderer/components/git/history-panel'
import { openInEditor } from '@renderer/components/git/open-in-editor'
import { DiffView } from '@renderer/components/git/diff-view'
import { syncState, type SyncState } from '@renderer/components/git/sync-state'
import { cn } from '@renderer/lib/utils'
import { useExplorerStore } from '@renderer/stores/explorer-store'
import { useGitStore, type GitTab } from '@renderer/stores/git-store'
import { useGitSetupStore } from '@renderer/stores/git-setup-store'
import { SetupAssistant } from '@renderer/components/git/setup-assistant'
import { useGitSyncStore } from '@renderer/stores/git-sync-store'
import { useProjectStore } from '@renderer/stores/project-store'
import { useVaultStore } from '@renderer/stores/vault-store'

/** The sync button (M6-09): fetch, pull, push or publish; while it runs, progress and cancel. */
function SyncControl({ sync }: { sync: SyncState }) {
  const { t, i18n } = useTranslation()
  const running = useGitSyncStore((state) => state.running)
  const failure = useGitSyncStore((state) => state.failure)
  const lastFetch = useGitSyncStore((state) => state.lastFetch)
  const run = useGitSyncStore((state) => state.run)
  const cancel = useGitSyncStore((state) => state.cancel)
  const dismiss = useGitSyncStore((state) => state.dismiss)
  const showSetup = useGitSetupStore((state) => state.show)
  const label =
    sync.kind === 'pull'
      ? t('gitView.sync.pull', { count: sync.behind })
      : sync.kind === 'push'
        ? t('gitView.sync.push', { count: sync.ahead })
        : t(`gitView.sync.${sync.kind}`)
  const kind = sync.kind === 'pull' ? 'pull' : sync.kind === 'fetch' ? 'fetch' : 'push'
  if (running) {
    const progress = running.progress
    return (
      <span className="flex items-center gap-2" data-testid="git-sync-running">
        <Busy
          label={`${t(`gitView.sync.running.${running.kind}`)}${
            progress
              ? ` ${progress.phase}${progress.percent !== undefined ? ` ${progress.percent} %` : ''}`
              : ''
          }`}
        />
        <Button size="sm" variant="ghost" data-testid="git-sync-cancel" onClick={cancel}>
          {t('gitView.sync.cancel')}
        </Button>
      </span>
    )
  }
  return (
    <span className="flex items-center gap-2">
      <Button
        size="sm"
        variant="outline"
        data-testid="git-sync"
        data-kind={sync.kind}
        onClick={() => {
          // "Connect a remote" is the assistant of M6-04.
          if (sync.kind === 'connect') showSetup('remote')
          else void run(kind)
        }}
      >
        {label}
      </Button>
      {sync.kind === 'fetch' && (
        <span className="text-xs text-muted-foreground" data-testid="git-last-fetch">
          {lastFetch === undefined
            ? t('gitView.sync.never')
            : t('gitView.sync.lastFetch', {
                when: new Intl.DateTimeFormat(i18n.language, { timeStyle: 'short' }).format(
                  lastFetch,
                ),
              })}
        </span>
      )}
      {failure && (
        <span
          className="flex max-w-xl items-center gap-1 text-xs text-destructive"
          data-testid="git-sync-error"
          role="alert"
          // Git's own text can be long (hints for the user); the bar shows the first lines only.
          title={failure.error.message}
        >
          <span className="line-clamp-2">
            {failure.kind === 'push' && failure.error.code === 'rejected'
              ? t('gitView.sync.rejected')
              : failure.error.message}
          </span>
          <button type="button" className="underline" onClick={dismiss}>
            ✕
          </button>
        </span>
      )}
    </span>
  )
}

/** Open changes before a pull: park them for the pull or cancel. */
function ParkDialog() {
  const { t } = useTranslation()
  const open = useGitSyncStore((state) => state.askPark)
  const run = useGitSyncStore((state) => state.run)
  const dismiss = useGitSyncStore((state) => state.dismiss)
  return (
    <Dialog open={open} onOpenChange={(next) => !next && dismiss()}>
      <DialogContent data-testid="pull-park-dialog">
        <DialogTitle className="font-display text-lg">{t('gitView.sync.dirtyTitle')}</DialogTitle>
        <DialogDescription>{t('gitView.sync.dirtyText')}</DialogDescription>
        <DialogFooter>
          <Button variant="ghost" onClick={dismiss}>
            {t('gitView.branch.cancel')}
          </Button>
          <Button data-testid="pull-park" onClick={() => void run('pull', { park: true })}>
            {t('gitView.sync.dirtyPark')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** A merge, rebase or cherry-pick that waits: how far it is, what is left, go on or cancel (M6-11). */
function OperationBanner({ operation }: { operation: 'merge' | 'rebase' | 'cherry-pick' }) {
  const { t } = useTranslation()
  const progress = useGitStore((state) => state.overview?.progress)
  const conflicts = useGitStore(
    (state) => state.changes.filter((c) => c.kind === 'conflicted').length,
  )
  const continueOperation = useGitStore((state) => state.continueOperation)
  const abortOperation = useGitStore((state) => state.abortOperation)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | undefined>()
  const act = (call: () => Promise<{ message: string } | undefined>) => {
    setBusy(true)
    setError(undefined)
    void call().then((problem) => {
      setBusy(false)
      setError(problem?.message)
    })
  }
  return (
    <div
      className="flex flex-wrap items-center gap-2 bg-warning/10 px-4 py-1.5 text-sm"
      data-testid="git-operation"
      data-operation={operation}
    >
      <GitMerge className="size-4" aria-hidden />
      <span>
        {t(`gitView.operation.${operation}`)}
        {progress && ` ${t('gitView.conflict.progress', progress)}`}{' '}
        <span data-testid="git-conflict-count">
          {conflicts > 0
            ? t('gitView.conflict.open', { count: conflicts })
            : t('gitView.conflict.none')}
        </span>
      </span>
      <Button
        size="sm"
        disabled={busy || conflicts > 0}
        data-testid="git-operation-continue"
        onClick={() => act(continueOperation)}
      >
        {t('gitView.conflict.continue')}
      </Button>
      <Button
        size="sm"
        variant="outline"
        disabled={busy}
        data-testid="git-operation-abort"
        onClick={() => act(abortOperation)}
      >
        {t('gitView.conflict.abort')}
      </Button>
      {error && (
        <span className="text-destructive" data-testid="git-operation-error">
          {error}
        </span>
      )}
    </div>
  )
}

/** The bar on top: the repository (always the open project), the branch and the sync button. */
function Bar() {
  const { t } = useTranslation()
  const projectName = useProjectStore((state) => state.project?.name)
  const status = useExplorerStore((state) => state.git)
  const remotes = useGitStore((state) => state.overview?.remotes.length ?? 0)
  const operation = useGitStore((state) => state.overview?.operation)
  const parkedHere = useGitStore((state) => state.parked.includes(status?.branch ?? ''))
  const restoreParked = useGitStore((state) => state.restoreParked)
  const [menu, setMenu] = useState(false)
  const [restoreError, setRestoreError] = useState<string | undefined>()
  const branch = status?.branch
  const sync = status ? syncState(status, remotes) : undefined

  return (
    <div className="border-b" data-testid="git-bar">
      <div className="flex items-center gap-3 px-4 py-2">
        <span className="text-sm" data-testid="git-repo">
          <span className="text-muted-foreground">{t('gitView.repository')}</span>{' '}
          <span className="font-medium">{projectName}</span>
        </span>
        <button
          type="button"
          className="flex items-center gap-1.5 rounded-md border px-2 py-1 text-sm outline-none hover:bg-accent/40 focus-visible:ring-[3px] focus-visible:ring-ring/50"
          data-testid="git-branch"
          data-detached={status?.detached || undefined}
          aria-label={t('gitView.branch.menu')}
          onClick={() => setMenu(true)}
        >
          <GitBranch className="size-4" aria-hidden />
          {branch === undefined
            ? t('gitView.noCommit')
            : status?.detached
              ? t('git.detached', { commit: branch })
              : branch}
        </button>
        <BranchMenu open={menu} onClose={() => setMenu(false)} />
        {sync && <SyncControl sync={sync} />}
      </div>
      {parkedHere && (
        <p
          className="flex items-center gap-2 bg-warning/10 px-4 py-1.5 text-sm"
          data-testid="git-parked"
        >
          {t('gitView.branch.parkedBanner')}
          <Button
            size="sm"
            variant="outline"
            data-testid="git-restore-parked"
            onClick={() =>
              void restoreParked().then((problem) => setRestoreError(problem?.message))
            }
          >
            {t('gitView.branch.restore')}
          </Button>
          {restoreError && <span className="text-destructive">{restoreError}</span>}
        </p>
      )}
      {status?.detached && (
        <p
          className="flex items-center gap-2 bg-warning/10 px-4 py-1.5 text-sm"
          data-testid="git-detached"
        >
          <AlertTriangle className="size-4" aria-hidden />
          {t('gitView.detachedHint')}
        </p>
      )}
      {operation && <OperationBanner operation={operation} />}
    </div>
  )
}

/** Above a diff with encrypted values: they are hidden, show them, or unlock the vault first (M6-10). */
function VaultNotice() {
  const { t } = useTranslation()
  const vault = useGitStore((state) => state.vaultDiff)
  const reveal = useGitStore((state) => state.revealValues)
  const setReveal = useGitStore((state) => state.setRevealValues)
  const reload = useGitStore((state) => state.reloadVaultDiff)
  const ask = useVaultStore((state) => state.ask)
  // An unlock in the dialog changes this; the diff is read again with the password.
  const unlockedIds = useVaultStore((state) =>
    (state.status?.ids ?? [])
      .filter((id) => id.unlocked)
      .map((id) => id.id)
      .join(','),
  )
  useEffect(() => {
    void reload()
  }, [unlockedIds, reload])
  if (vault === undefined || vault.status === 'plain') return null
  const lockedId = vault.status === 'locked' ? vault.id : vault.lockedIds[0]
  return (
    <div
      className="flex flex-wrap items-center gap-2 border-b bg-muted/40 px-3 py-1.5 text-sm"
      data-testid="vault-diff-notice"
    >
      <Lock className="size-4" aria-hidden />
      <span className="flex-1">
        {vault.status === 'locked'
          ? t('gitView.vault.locked', { id: vault.id })
          : lockedId
            ? t('gitView.vault.someLocked', { id: lockedId })
            : reveal
              ? t('gitView.vault.shown')
              : t('gitView.vault.hidden')}
      </span>
      {lockedId !== undefined && (
        <Button size="sm" data-testid="vault-diff-unlock" onClick={() => ask(lockedId)}>
          {t('gitView.vault.unlock')}
        </Button>
      )}
      {vault.status === 'ok' && (
        <Button
          size="sm"
          variant="outline"
          aria-pressed={reveal}
          data-testid="vault-diff-reveal"
          onClick={() => void setReveal(!reveal)}
        >
          {reveal ? t('gitView.vault.hide') : t('gitView.vault.show')}
        </Button>
      )}
    </div>
  )
}

/** The diff of the selected file, with the switch between the two views. */
function DiffPane() {
  const { t } = useTranslation()
  const selected = useGitStore((state) => state.selected)
  const diff = useGitStore((state) => state.diff)
  const mode = useGitStore((state) => state.diffMode)
  const setMode = useGitStore((state) => state.setDiffMode)
  const vault = useGitStore((state) => state.vaultDiff)
  if (selected === undefined) return <div className="flex-1" />
  return (
    <div className="flex min-w-0 flex-1 flex-col" data-testid="diff-pane" data-path={selected}>
      <div className="flex items-center gap-2 border-b px-3 py-1.5 text-sm">
        <span className="min-w-0 flex-1 truncate font-medium" data-testid="diff-title">
          {selected}
        </span>
        <Button size="sm" variant="ghost" onClick={() => openInEditor(selected)}>
          {t('gitView.changes.openInEditor')}
        </Button>
        <div role="group" aria-label={t('gitView.diff.view')} className="flex gap-1">
          {(['unified', 'split'] as const).map((id) => (
            <Button
              key={id}
              size="sm"
              variant={mode === id ? 'secondary' : 'ghost'}
              aria-pressed={mode === id}
              onClick={() => setMode(id)}
              data-testid={`diff-mode-${id}`}
            >
              {t(`gitView.diff.${id}`)}
            </Button>
          ))}
        </div>
      </div>
      <VaultNotice />
      <div className="min-h-0 flex-1 overflow-auto">
        {vault?.status === 'locked' ? (
          <p className="p-4 text-sm text-muted-foreground" data-testid="vault-diff-locked">
            {t('gitView.vault.lockedFile')}
          </p>
        ) : vault?.status === 'ok' ? (
          <DiffView diff={vault.diff} mode={mode} onOpenInEditor={() => openInEditor(selected)} />
        ) : (
          diff && <DiffView diff={diff} mode={mode} onOpenInEditor={() => openInEditor(selected)} />
        )}
      </div>
    </div>
  )
}

function Tabs() {
  const { t } = useTranslation()
  const tab = useGitStore((state) => state.tab)
  const setTab = useGitStore((state) => state.setTab)
  const count = useGitStore((state) => state.changes.length)
  const tabs: GitTab[] = ['changes', 'history']
  return (
    <div role="tablist" className="flex gap-1 border-b px-4" aria-label={t('gitView.tabs')}>
      {tabs.map((id) => (
        <button
          key={id}
          type="button"
          role="tab"
          aria-selected={tab === id}
          onClick={() => setTab(id)}
          data-testid={`git-tab-${id}`}
          className={cn(
            'border-b-2 px-3 py-2 text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50',
            tab === id
              ? 'border-primary font-medium'
              : 'border-transparent text-muted-foreground hover:text-foreground',
          )}
        >
          {t(`gitView.tab.${id}`)}
          {id === 'changes' && count > 0 && (
            <span className="ml-1.5 rounded-full bg-muted px-1.5 text-xs" data-testid="git-count">
              {count}
            </span>
          )}
        </button>
      ))}
    </div>
  )
}

/** The project is not in a repository (or Git is missing): says so and what to do. */
function Empty({ reason }: { reason: 'no-repo' | 'no-git' }) {
  const { t } = useTranslation()
  const showSetup = useGitSetupStore((state) => state.show)
  return (
    <section
      className="flex h-full flex-col items-center justify-center gap-3 p-8 text-center"
      data-testid={`git-empty-${reason}`}
    >
      <GitBranch className="size-8 text-muted-foreground" aria-hidden />
      <h1 className="font-display text-2xl">{t(`gitView.empty.${reason}.title`)}</h1>
      <p className="max-w-md text-sm text-muted-foreground">{t(`gitView.empty.${reason}.text`)}</p>
      {reason === 'no-repo' && (
        <Button data-testid="git-setup" onClick={() => showSetup('repo')}>
          {t('gitView.empty.setup')}
        </Button>
      )}
    </section>
  )
}

export function GitView() {
  const { t } = useTranslation()
  const repo = useGitStore((state) => state.repo)
  const tab = useGitStore((state) => state.tab)
  const load = useGitStore((state) => state.load)
  // The explorer reads the Git status again whenever `.git` or a file changes: so does this view.
  const status = useExplorerStore((state) => state.git)
  const project = useProjectStore((state) => state.project?.path)

  useEffect(() => {
    void load()
  }, [load, status, project])

  // The assistant stays mounted when the repository it creates replaces the empty state.
  return (
    <>
      {repo === 'no-repo' || repo === 'no-git' ? (
        <Empty reason={repo} />
      ) : (
        <section className="flex h-full flex-col" aria-label={t('nav.git')} data-testid="git-view">
          <Bar />
          <ParkDialog />
          <Tabs />
          {tab === 'changes' ? (
            <div className="flex min-h-0 flex-1" data-testid="git-changes">
              <div className="flex w-80 shrink-0 flex-col overflow-y-auto border-r">
                <ChangeList />
                <CommitBox />
              </div>
              <DiffPane />
            </div>
          ) : (
            <HistoryPanel />
          )}
        </section>
      )}
      <SetupAssistant />
    </>
  )
}
