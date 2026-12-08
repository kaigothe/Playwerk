import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AlertTriangle, GitBranch, GitMerge } from 'lucide-react'
import { Button } from '@renderer/components/ui/button'
import { BranchMenu } from '@renderer/components/git/branch-menu'
import { CommitBox } from '@renderer/components/git/commit-box'
import { ChangeList } from '@renderer/components/git/change-list'
import { HistoryPanel } from '@renderer/components/git/history-panel'
import { openInEditor } from '@renderer/components/git/open-in-editor'
import { DiffView } from '@renderer/components/git/diff-view'
import { syncState } from '@renderer/components/git/sync-state'
import { cn } from '@renderer/lib/utils'
import { useExplorerStore } from '@renderer/stores/explorer-store'
import { useGitStore, type GitTab } from '@renderer/stores/git-store'
import { useProjectStore } from '@renderer/stores/project-store'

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
        {sync && (
          // Fetch, pull and push come with M6-09, the assistant for "connect" with M6-04.
          <Button size="sm" variant="outline" disabled data-testid="git-sync" data-kind={sync.kind}>
            {sync.kind === 'pull'
              ? t('gitView.sync.pull', { count: sync.behind })
              : sync.kind === 'push'
                ? t('gitView.sync.push', { count: sync.ahead })
                : t(`gitView.sync.${sync.kind}`)}
          </Button>
        )}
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
      {operation && (
        <p
          className="flex items-center gap-2 bg-warning/10 px-4 py-1.5 text-sm"
          data-testid="git-operation"
          data-operation={operation}
        >
          <GitMerge className="size-4" aria-hidden />
          {t(`gitView.operation.${operation}`)}
        </p>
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
      <div className="min-h-0 flex-1 overflow-auto">
        {diff && <DiffView diff={diff} mode={mode} onOpenInEditor={() => openInEditor(selected)} />}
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
  return (
    <section
      className="flex h-full flex-col items-center justify-center gap-3 p-8 text-center"
      data-testid={`git-empty-${reason}`}
    >
      <GitBranch className="size-8 text-muted-foreground" aria-hidden />
      <h1 className="font-display text-2xl">{t(`gitView.empty.${reason}.title`)}</h1>
      <p className="max-w-md text-sm text-muted-foreground">{t(`gitView.empty.${reason}.text`)}</p>
      {reason === 'no-repo' && (
        // The assistant is M6-04.
        <Button disabled data-testid="git-setup">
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

  if (repo === 'no-repo' || repo === 'no-git') return <Empty reason={repo} />
  return (
    <section className="flex h-full flex-col" aria-label={t('nav.git')} data-testid="git-view">
      <Bar />
      <Tabs />
      {tab === 'changes' ? (
        <div className="flex min-h-0 flex-1" data-testid="git-changes">
          <div className="flex w-80 shrink-0 flex-col border-r">
            <ChangeList />
            <CommitBox />
          </div>
          <DiffPane />
        </div>
      ) : (
        <HistoryPanel />
      )}
    </section>
  )
}
