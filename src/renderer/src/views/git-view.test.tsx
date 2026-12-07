import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import type { GitOverview } from '@shared/git'
import type { GitStatus } from '@shared/workspace'
import { useExplorerStore } from '@renderer/stores/explorer-store'
import { useGitStore } from '@renderer/stores/git-store'
import { GitView } from './git-view'

const overview = (extra: Partial<GitOverview> = {}): GitOverview => ({
  branches: [],
  remotes: [],
  stashes: [],
  ...extra,
})

const status = (extra: Partial<GitStatus> = {}): GitStatus => ({
  isRepo: true,
  branch: 'main',
  files: {},
  dirtyDirs: [],
  ...extra,
})

function answer(changes: unknown, over?: unknown) {
  vi.spyOn(window.playwerk.git, 'changes').mockResolvedValue({ ok: true, value: changes } as never)
  vi.spyOn(window.playwerk.git, 'overview').mockResolvedValue({
    ok: true,
    value: over ?? { status: 'ok', ...overview() },
  } as never)
}

beforeEach(() => {
  useGitStore.getState().reset()
  useExplorerStore.setState({ git: undefined })
})

describe('GitView', () => {
  it('says so when the project is not a repository', async () => {
    answer({ status: 'no-repo' })
    render(<GitView />)
    expect(await screen.findByTestId('git-empty-no-repo')).toBeInTheDocument()
    expect(screen.getByTestId('git-setup')).toBeInTheDocument()
  })

  it('points to the installation without Git', async () => {
    answer({ status: 'no-git' })
    render(<GitView />)
    expect(await screen.findByTestId('git-empty-no-git')).toBeInTheDocument()
    expect(screen.queryByTestId('git-setup')).toBeNull()
  })

  it('shows branch, sync state and the tabs of a repository', async () => {
    answer(
      {
        status: 'ok',
        changes: [{ path: 'a.yml', kind: 'modified', staged: false, unstaged: true }],
      },
      { status: 'ok', ...overview({ remotes: [{ name: 'origin', fetchUrl: 'x', pushUrl: 'x' }] }) },
    )
    useExplorerStore.setState({ git: status({ upstream: 'origin/main', ahead: 2, behind: 0 }) })
    render(<GitView />)
    expect(await screen.findByTestId('git-branch')).toHaveTextContent('main')
    await waitFor(() => expect(screen.getByTestId('git-sync')).toHaveAttribute('data-kind', 'push'))
    expect(screen.getByTestId('git-sync')).toHaveTextContent('Push ↑2')
    expect(screen.getByTestId('git-count')).toHaveTextContent('1')
    expect(screen.getByTestId('git-tab-changes')).toHaveAttribute('aria-selected', 'true')
  })

  it('warns about a detached HEAD and a running rebase', async () => {
    answer({ status: 'ok', changes: [] }, { status: 'ok', ...overview({ operation: 'rebase' }) })
    useExplorerStore.setState({ git: status({ detached: true, branch: 'abc1234' }) })
    render(<GitView />)
    expect(await screen.findByTestId('git-detached')).toBeInTheDocument()
    await waitFor(() =>
      expect(screen.getByTestId('git-operation')).toHaveAttribute('data-operation', 'rebase'),
    )
    expect(screen.getByTestId('git-branch')).toHaveTextContent('abc1234')
  })
})
