import { appendFile, mkdir, mkdtemp, rename, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { isIgnoredPath, watchProject, type ProjectWatcher } from './watcher'

describe('isIgnoredPath', () => {
  const root = '/work/project'
  it.each([
    ['/work/project/node_modules/x/index.js', true],
    ['/work/project/sub/node_modules', true],
    ['/work/project/.venv/lib/python3', true],
    ['/work/project/.ansible/collections/ansible_collections/x', true],
    ['/work/project/roles/a/__pycache__/m.pyc', true],
    ['/work/project/.git/objects/ab/cdef', true],
    ['/work/project/.git/index.lock', true],
    ['/work/project/.git/refs/heads/main.lock', true],
    ['/work/project/.git', false],
    ['/work/project/.git/HEAD', false],
    ['/work/project/.git/index', false],
    ['/work/project/.git/refs', false],
    ['/work/project/.git/refs/heads/main', false],
    ['/work/project/site.yml', false],
    ['/work/project/.github/ci.yml', false],
    ['/work/project/.gitignore', false],
    ['/work/project', false],
  ])('%s → ignored: %s', (path, ignored) => {
    expect(isIgnoredPath(root, path)).toBe(ignored)
  })
})

describe('watchProject', () => {
  const open: ProjectWatcher[] = []
  afterEach(async () => {
    await Promise.all(open.splice(0).map((watcher) => watcher.close()))
  })

  async function project(): Promise<string> {
    const root = await mkdtemp(join(tmpdir(), 'playwerk-watch-'))
    await mkdir(join(root, 'node_modules'))
    await mkdir(join(root, '.git', 'objects'), { recursive: true })
    await writeFile(join(root, 'site.yml'), 'a')
    await writeFile(join(root, '.git', 'HEAD'), 'ref: refs/heads/main\n')
    return root
  }

  /** Starts watching and waits until chokidar is ready (it has no ready event we expose). */
  async function start(root: string, debounceMs = 50) {
    const onChange = vi.fn()
    open.push(watchProject(root, onChange, { debounceMs }))
    // Files created just before the watch can still be reported (macOS replays recent events);
    // wait that out, so a test sees only what it does itself.
    await new Promise((resolve) => setTimeout(resolve, 1000))
    onChange.mockClear()
    return onChange
  }

  it('reports a change to a file', async () => {
    const root = await project()
    const onChange = await start(root)
    await appendFile(join(root, 'site.yml'), 'more')
    await vi.waitFor(() => expect(onChange).toHaveBeenCalled(), { timeout: 5000 })
  })

  it('reports new, renamed and nested files', async () => {
    const root = await project()
    const onChange = await start(root)
    await mkdir(join(root, 'roles/web/tasks'), { recursive: true })
    await writeFile(join(root, 'roles/web/tasks/main.yml'), '')
    await vi.waitFor(() => expect(onChange).toHaveBeenCalled(), { timeout: 5000 })

    onChange.mockClear()
    await rename(join(root, 'site.yml'), join(root, 'main.yml'))
    await vi.waitFor(() => expect(onChange).toHaveBeenCalled(), { timeout: 5000 })
  })

  it('reports Git changing its HEAD (a checkout)', async () => {
    const root = await project()
    const onChange = await start(root)
    await writeFile(join(root, '.git', 'HEAD'), 'ref: refs/heads/other\n')
    await vi.waitFor(() => expect(onChange).toHaveBeenCalled(), { timeout: 5000 })
  })

  it('stays quiet about node_modules and the inside of .git/objects', async () => {
    const root = await project()
    const onChange = await start(root)
    await writeFile(join(root, 'node_modules', 'x.js'), 'x')
    await writeFile(join(root, '.git', 'objects', 'blob'), 'x')
    await new Promise((resolve) => setTimeout(resolve, 600))
    expect(onChange).not.toHaveBeenCalled()
  })

  it('merges a burst of changes into one report', async () => {
    const root = await project()
    const onChange = await start(root, 300)
    for (let i = 0; i < 20; i++) await writeFile(join(root, `f${i}.yml`), String(i))
    await vi.waitFor(() => expect(onChange).toHaveBeenCalled(), { timeout: 5000 })
    await new Promise((resolve) => setTimeout(resolve, 800))
    // 20 writes are a handful of reports at most, not 20 (the file system may split a burst).
    expect(onChange.mock.calls.length).toBeLessThanOrEqual(3)
  })

  it('reports nothing after it was closed', async () => {
    const root = await project()
    const onChange = vi.fn()
    const watcher = watchProject(root, onChange, { debounceMs: 50 })
    await new Promise((resolve) => setTimeout(resolve, 1000))
    await watcher.close()
    onChange.mockClear()
    await writeFile(join(root, 'late.yml'), 'x')
    await new Promise((resolve) => setTimeout(resolve, 500))
    expect(onChange).not.toHaveBeenCalled()
  })

  // On macOS every watched folder was a handle of its own, and closing them blocked the main
  // process for tens of seconds with a project like a local `.ansible/collections` (1,500 folders):
  // the window closed, the tray menu froze.
  it('closes quickly even with thousands of folders', async () => {
    const root = await project()
    for (let i = 0; i < 1500; i++) {
      await mkdir(join(root, 'tree', `a${i % 30}`, `b${i}`), { recursive: true })
    }
    const watcher = watchProject(root, () => undefined, { debounceMs: 50 })
    await new Promise((resolve) => setTimeout(resolve, 3000))
    const started = Date.now()
    await watcher.close()
    expect(Date.now() - started).toBeLessThan(3000)
  }, 120_000)
})
