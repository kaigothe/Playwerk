import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { promisify } from 'node:util'

const run = promisify(execFile)

/** Runs git in `cwd` with a fixed identity, so tests do not depend on the machine's config. */
export async function git(cwd: string, ...args: string[]): Promise<string> {
  const { stdout } = await run(
    'git',
    [
      '-c',
      'user.name=Test',
      '-c',
      'user.email=test@example.com',
      '-c',
      'commit.gpgsign=false',
      ...args,
    ],
    { cwd },
  )
  return stdout
}

export async function tempDir(prefix: string): Promise<string> {
  return mkdtemp(join(tmpdir(), `playwerk-${prefix}-`))
}

/** Writes files (path → content) below `root`, creating folders. */
export async function writeFiles(root: string, files: Record<string, string>): Promise<void> {
  for (const [path, content] of Object.entries(files)) {
    const absolute = join(root, path)
    await mkdir(dirname(absolute), { recursive: true })
    await writeFile(absolute, content)
  }
}

/** A repository with one commit containing `files`. */
export async function repoWith(files: Record<string, string>): Promise<string> {
  const root = await tempDir('repo')
  await git(root, 'init', '-q', '-b', 'main')
  await writeFiles(root, files)
  await git(root, 'add', '-A')
  await git(root, 'commit', '-q', '-m', 'init')
  return root
}
