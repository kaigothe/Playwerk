import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { LocalController } from '../../src/main/bridge/local-controller'
import { readGitStatus } from '../../src/main/git/status'
import { listDirectory } from '../../src/main/workspace/tree'
import { git, tempDir } from './git-helpers'
import { hasCommand, isCI } from './helpers'

const gitAvailable = await hasCommand('git')

/**
 * A project with 5,000 files must open in under two seconds (M1-06 acceptance). "Open" is what
 * the window waits for: the first folder level and the Git status. Deeper folders are read when
 * the user opens them, so those are timed as well, as the sum over every folder.
 */
describe.skipIf(!gitAvailable && !isCI)('opening a project with 5,000 files', () => {
  it('lists the top level and reads the Git status in under two seconds', async () => {
    const root = await tempDir('bench')
    await git(root, 'init', '-q', '-b', 'main')
    // 50 folders with 100 files each; half of them YAML, so their beginnings are read too.
    for (let d = 0; d < 50; d++) {
      const dir = join(root, `group${String(d).padStart(2, '0')}`)
      await mkdir(dir)
      await Promise.all(
        Array.from({ length: 100 }, (_, f) =>
          writeFile(join(dir, f % 2 === 0 ? `file${f}.yml` : `file${f}.txt`), '- hosts: all\n'),
        ),
      )
    }
    await git(root, 'add', '-A')
    await git(root, 'commit', '-q', '-m', 'many files')
    // Some changes, so the status has something to say.
    await writeFile(join(root, 'group00/file0.yml'), 'changed')
    await writeFile(join(root, 'group01/new.yml'), 'n')

    const controller = new LocalController(process.env as Record<string, string>)

    const started = performance.now()
    const [top, status] = await Promise.all([
      listDirectory(root, ''),
      readGitStatus(controller, root),
    ])
    const opened = performance.now() - started

    expect(top.entries).toHaveLength(50)
    expect(status.files).toMatchObject({
      'group00/file0.yml': 'modified',
      'group01/new.yml': 'untracked',
    })
    expect(opened).toBeLessThan(2000)

    const everyFolder = performance.now()
    let total = 0
    for (const entry of top.entries) total += (await listDirectory(root, entry.path)).entries.length
    // 5,000 files plus the one the test added.
    expect(total).toBe(5001)
    expect(performance.now() - everyFolder).toBeLessThan(2000)
  }, 60_000)

  it('lists one folder with 5,000 files in under two seconds', async () => {
    const root = await tempDir('bench-flat')
    await Promise.all(
      Array.from({ length: 5000 }, (_, i) =>
        writeFile(join(root, `play${i}.yml`), '- hosts: all\n'),
      ),
    )
    const started = performance.now()
    const listing = await listDirectory(root, '')
    expect(listing.entries).toHaveLength(5000)
    expect(listing.entries[0]).toMatchObject({ kind: 'playbook' })
    expect(performance.now() - started).toBeLessThan(2000)
  }, 60_000)
})
