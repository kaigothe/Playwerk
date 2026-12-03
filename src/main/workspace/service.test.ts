import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { WorkspaceChange } from '@shared/workspace'
import { LocalController } from '../bridge/local-controller'
import { NoProjectError, WorkspaceService } from './service'

async function service(open = true) {
  const root = await mkdtemp(join(tmpdir(), 'playwerk-service-'))
  await writeFile(join(root, 'site.yml'), '- hosts: all\n')
  const trash = vi.fn().mockResolvedValue(undefined)
  const show = vi.fn()
  return {
    root,
    trash,
    show,
    workspace: new WorkspaceService({
      getRoot: () => Promise.resolve(open ? root : undefined),
      getController: () => Promise.resolve(new LocalController({ PATH: '/nonexistent' })),
      trash,
      show,
      debounceMs: 50,
    }),
  }
}

describe('WorkspaceService', () => {
  it('lists, creates, renames and trashes in the open project', async () => {
    const { workspace, trash, root } = await service()
    await workspace.create('new.yml', 'file')
    await workspace.rename('new.yml', 'renamed.yml')
    expect((await workspace.list('')).entries.map((entry) => entry.name)).toEqual([
      'renamed.yml',
      'site.yml',
    ])

    await workspace.trash('renamed.yml')
    expect(trash).toHaveBeenCalledWith(join(root, 'renamed.yml'))
  })

  it('shows an entry in the file manager with its absolute path', async () => {
    const { workspace, show, root } = await service()
    await workspace.reveal('site.yml')
    expect(show).toHaveBeenCalledWith(join(root, 'site.yml'))
  })

  it('refuses everything while no project is open', async () => {
    const { workspace } = await service(false)
    await expect(workspace.list('')).rejects.toBeInstanceOf(NoProjectError)
    await expect(workspace.create('a', 'file')).rejects.toBeInstanceOf(NoProjectError)
    await expect(workspace.rename('a', 'b')).rejects.toBeInstanceOf(NoProjectError)
    await expect(workspace.trash('a')).rejects.toBeInstanceOf(NoProjectError)
    await expect(workspace.reveal('a')).rejects.toBeInstanceOf(NoProjectError)
    await expect(workspace.gitStatus()).rejects.toBeInstanceOf(NoProjectError)
  })

  it('has no Git status without Git, and that is no error', async () => {
    const { workspace } = await service()
    expect(await workspace.gitStatus()).toEqual({ isRepo: false, files: {}, dirtyDirs: [] })
  })

  describe('watch', () => {
    it('reports changes until it is aborted, then resolves', async () => {
      const { workspace, root } = await service()
      const changes: WorkspaceChange[] = []
      const abort = new AbortController()
      const done = workspace.watch((change) => changes.push(change), abort.signal)

      await new Promise((resolve) => setTimeout(resolve, 500))
      await writeFile(join(root, 'site.yml'), 'changed')
      await vi.waitFor(() => expect(changes).toEqual([{ type: 'changed' }]), { timeout: 5000 })

      abort.abort()
      await done
    })

    it('ends at once when no project is open or it was aborted before it began', async () => {
      const none = await service(false)
      await none.workspace.watch(() => undefined, new AbortController().signal)

      const { workspace } = await service()
      const abort = new AbortController()
      abort.abort()
      await workspace.watch(() => undefined, abort.signal)
    })
  })
})
