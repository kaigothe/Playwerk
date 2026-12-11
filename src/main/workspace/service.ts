import { readFile, stat } from 'node:fs/promises'
import { normaliseRelative, resolveInside } from './safe-path'
import { DIFF_MAX_BYTES, type VaultDiffResult } from '@shared/git'
import type {
  DirectoryListing,
  FileContent,
  FileStat,
  GitStatus,
  WorkspaceChange,
} from '@shared/workspace'
import type { Controller } from '../bridge/controller'
import {
  createBranch,
  deleteBranch,
  parkedBranches,
  renameBranch,
  restoreParked,
  switchBranch,
  type SwitchChanges,
} from '../git/branches'
import { abortOperation, continueOperation, markResolved, mergeBranch } from '../git/operations'
import { vaultDiff, type VaultDiffDeps } from '../git/vault-diff'
import { checkRemote, connectRemote, type ConnectRequest } from '../git/remote'
import { setupInfo, setupRepository, type SetupDeps, type SetupRequest } from '../git/setup'
import { commitFiles, undoLastCommit, type CommitRequest } from '../git/committer'
import { revertCommit } from '../git/revert'
import { addToGitignore, discardChanges } from '../git/discard'
import { GitReader } from '../git/reader'
import { readGitStatus } from '../git/status'
import { writerFor, type GitWriter } from '../git/writer'
import {
  copyEntry,
  createEntry,
  createRole,
  renameEntry,
  revealPath,
  trashEntry,
  writeGeneratedRole,
} from './actions'
import { readTextFile, statFiles, writeTextFile, type WriteOptions } from './files'
import { listPaths } from './paths'
import { listDirectory } from './tree'
import { watchProject } from './watcher'

/** Raised when a call needs a project and none is open. */
export class NoProjectError extends Error {
  constructor() {
    super('No project is open.')
    this.name = 'NoProjectError'
  }
}

export interface WorkspaceDeps {
  /** The folder of the open project, or undefined. */
  getRoot: () => Promise<string | undefined>
  getController: () => Promise<Controller>
  /** Moves an absolute path to the system's trash. */
  trash: (absolute: string) => Promise<void>
  /** Shows an absolute path in the system's file manager. */
  show: (absolute: string) => void
  /** The environment the tools run with (PATH, SSH agent); empty when unknown. */
  getEnv?: () => Promise<Record<string, string>>
  debounceMs?: number
}

/**
 * What the file tree and the Git information need, for the project that is open: listing,
 * file actions, Git status, and a watch on the folder. Every path it gets is relative to the
 * project and checked against it; the window never passes absolute paths.
 */
export class WorkspaceService {
  constructor(private readonly deps: WorkspaceDeps) {}

  private async root(): Promise<string> {
    const root = await this.deps.getRoot()
    if (!root) throw new NoProjectError()
    return root
  }

  async list(dir: string): Promise<DirectoryListing> {
    return listDirectory(await this.root(), dir)
  }

  async paths(): Promise<string[]> {
    return listPaths(await this.root())
  }

  async create(path: string, kind: 'file' | 'directory'): Promise<void> {
    await createEntry(await this.root(), path, kind)
  }

  async rename(from: string, to: string): Promise<void> {
    await renameEntry(await this.root(), from, to)
  }

  async copy(from: string, to: string): Promise<void> {
    await copyEntry(await this.root(), from, to)
  }

  async createRole(dir: string, name: string): Promise<void> {
    await createRole(await this.root(), dir, name)
  }

  async createGeneratedRole(
    name: string,
    files: { path: string; content: string }[],
  ): Promise<string[]> {
    return writeGeneratedRole(await this.root(), name, files)
  }

  async trash(path: string): Promise<void> {
    await trashEntry(await this.root(), path, this.deps.trash)
  }

  async reveal(path: string): Promise<void> {
    this.deps.show(await revealPath(await this.root(), path))
  }

  async readFile(path: string): Promise<FileContent> {
    return readTextFile(await this.root(), path)
  }

  async writeFile(path: string, content: string, options: WriteOptions): Promise<FileStat> {
    return writeTextFile(await this.root(), path, content, options)
  }

  async stat(paths: string[]): Promise<Record<string, FileStat | null>> {
    return statFiles(await this.root(), paths)
  }

  /** The queue for everything that changes the repository of the project that is open. */
  async gitWriter(): Promise<GitWriter> {
    const env = (await this.deps.getEnv?.()) ?? {}
    return writerFor(await this.root(), await this.deps.getController(), env)
  }

  /** The reader for Git questions of the project that is open. */
  async gitReader(): Promise<GitReader> {
    return new GitReader(await this.deps.getController(), await this.root())
  }

  async gitCommit(request: CommitRequest): Promise<string> {
    return commitFiles(await this.gitWriter(), request)
  }

  async gitUndoCommit(): Promise<void> {
    await undoLastCommit(await this.gitWriter())
  }

  /** Takes back the changes of whole files; new ones go to the trash. */
  async gitDiscard(paths: string[]): Promise<void> {
    const root = await this.root()
    const writer = await this.gitWriter()
    await discardChanges(writer, root, paths, (rel) => this.trash(rel))
  }

  /** Adds a path to the project's `.gitignore`. */
  async gitIgnore(path: string): Promise<void> {
    await addToGitignore(await this.root(), path)
  }

  async gitRevert(sha: string): Promise<string> {
    return revertCommit(await this.gitWriter(), sha)
  }

  /** The diff of a file with encrypted values; both states are read here and never leave unhidden. */
  async gitVaultDiff(
    path: string,
    reveal: boolean,
    decrypt: VaultDiffDeps['decrypt'],
  ): Promise<VaultDiffResult> {
    const root = await this.root()
    const rel = normaliseRelative(path)
    const absolute = await resolveInside(root, rel)
    const info = await stat(absolute).catch(() => undefined)
    if (info && info.size > DIFF_MAX_BYTES) return { status: 'plain' }
    const after = info?.isFile() ? await readFile(absolute, 'utf8') : ''
    const before = await (await this.gitReader()).headText(rel)
    return vaultDiff(before, after, { decrypt }, reveal)
  }

  async gitMarkResolved(paths: string[]) {
    await markResolved(await this.gitWriter(), paths)
  }

  async gitContinue() {
    return continueOperation(await this.gitWriter())
  }

  async gitAbort() {
    await abortOperation(await this.gitWriter())
  }

  async gitMerge(name: string) {
    return mergeBranch(await this.gitWriter(), name)
  }

  async gitSetupInfo() {
    return setupInfo(await this.gitWriter(), await this.root())
  }

  async gitSetup(request: SetupRequest, deps: SetupDeps) {
    return setupRepository(await this.gitWriter(), await this.root(), request, deps)
  }

  async gitCheckRemote(url: string) {
    return checkRemote(await this.gitWriter(), url)
  }

  async gitConnectRemote(request: ConnectRequest) {
    return connectRemote(await this.gitWriter(), request)
  }

  async gitSwitchBranch(name: string, changes: SwitchChanges): Promise<void> {
    await switchBranch(await this.gitWriter(), name, changes)
  }

  async gitCreateBranch(name: string): Promise<void> {
    await createBranch(await this.gitWriter(), name)
  }

  async gitRenameBranch(from: string, to: string): Promise<void> {
    await renameBranch(await this.gitWriter(), from, to)
  }

  async gitDeleteBranch(name: string, force: boolean): Promise<void> {
    await deleteBranch(await this.gitWriter(), name, force)
  }

  async gitParkedBranches(): Promise<string[]> {
    return parkedBranches(await this.gitWriter())
  }

  async gitRestoreParked(): Promise<void> {
    await restoreParked(await this.gitWriter())
  }

  async gitStatus(): Promise<GitStatus> {
    return readGitStatus(await this.deps.getController(), await this.root())
  }

  /**
   * Reports changes in the project until `signal` aborts. Resolves when the watch has ended.
   * With no project open it ends at once.
   */
  async watch(onChange: (change: WorkspaceChange) => void, signal: AbortSignal): Promise<void> {
    const root = await this.deps.getRoot()
    if (!root || signal.aborted) return

    const watcher = watchProject(root, () => onChange({ type: 'changed' }), {
      ...(this.deps.debounceMs !== undefined && { debounceMs: this.deps.debounceMs }),
    })
    await new Promise<void>((resolve) =>
      signal.addEventListener('abort', () => resolve(), { once: true }),
    )
    await watcher.close()
  }
}
