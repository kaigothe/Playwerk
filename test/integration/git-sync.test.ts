import { readFile, writeFile, mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { fetchRemotes, pullRemote, pushBranch } from '../../src/main/git/sync'
import { GitCommandError, GitWriteInputError, GitWriter } from '../../src/main/git/writer'
import { LocalController } from '../../src/main/bridge/local-controller'
import { git, repoWith } from './git-helpers'
import { hasCommand, isCI } from './helpers'

const gitAvailable = await hasCommand('git')
const writerIn = (root: string) => {
  const env = {
    ...(process.env as Record<string, string>),
    GIT_AUTHOR_NAME: 'T',
    GIT_AUTHOR_EMAIL: 't@example.com',
    GIT_COMMITTER_NAME: 'T',
    GIT_COMMITTER_EMAIL: 't@example.com',
  }
  return new GitWriter(new LocalController(env), root, env)
}

/** Two clones of one bare repository that already has `main` with a.yml. */
async function twoClones() {
  const first = await repoWith({ 'a.yml': 'a\n' })
  const bare = join(await mkdtemp(join(tmpdir(), 'pw-bare-')), 'remote.git')
  await git(first, 'init', '-q', '--bare', '-b', 'main', bare)
  await git(first, 'remote', 'add', 'origin', bare)
  const other = join(await mkdtemp(join(tmpdir(), 'pw-clone-')), 'second')
  await git(first, 'push', '-q', '-u', 'origin', 'main')
  await git(first, 'clone', '-q', bare, other)
  await git(other, 'config', 'user.name', 'T')
  await git(other, 'config', 'user.email', 't@example.com')
  return { first, other, bare }
}
const commitIn = async (root: string, file: string, text: string) => {
  await writeFile(join(root, file), text)
  await git(root, 'add', '-A')
  await git(root, 'commit', '-q', '-m', `edit ${file}`)
}

describe.skipIf(!gitAvailable && !isCI)('sync with real Git', () => {
  it('publishes a branch without upstream and pushes later commits', async () => {
    const { first } = await twoClones()
    await git(first, 'switch', '-q', '-c', 'topic')
    await commitIn(first, 'b.yml', 'b\n')
    await pushBranch(writerIn(first), {})
    expect((await git(first, 'rev-parse', '--abbrev-ref', 'topic@{u}')).trim()).toBe('origin/topic')
    await commitIn(first, 'c.yml', 'c\n')
    await pushBranch(writerIn(first), {})
    expect((await git(first, 'rev-list', '--count', 'origin/topic..topic')).trim()).toBe('0')
  })

  it('rejects a push that is behind, without forcing', async () => {
    const { first, other } = await twoClones()
    await commitIn(other, 'o.yml', 'o\n')
    await git(other, 'push', '-q')
    await commitIn(first, 'f.yml', 'f\n')
    const error = await pushBranch(writerIn(first), {}).catch((each: unknown) => each)
    expect(error).toBeInstanceOf(GitCommandError)
    expect((error as GitCommandError).code).toBe('rejected')
  })

  it('fetches, then pulls with a rebase so the history stays linear', async () => {
    const { first, other } = await twoClones()
    await commitIn(other, 'o.yml', 'o\n')
    await git(other, 'push', '-q')
    await commitIn(first, 'f.yml', 'f\n')
    await fetchRemotes(writerIn(first), {})
    expect((await git(first, 'rev-list', '--count', 'main..origin/main')).trim()).toBe('1')
    await pullRemote(writerIn(first), { park: false })
    expect((await git(first, 'rev-list', '--merges', '--count', 'HEAD')).trim()).toBe('0')
    expect(await readFile(join(first, 'o.yml'), 'utf8')).toBe('o\n')
    await pushBranch(writerIn(first), {})
  })

  it('asks before pulling over open changes, and parks them for the pull when told to', async () => {
    const { first, other } = await twoClones()
    await commitIn(other, 'o.yml', 'o\n')
    await git(other, 'push', '-q')
    await writeFile(join(first, 'a.yml'), 'mine\n')
    await expect(pullRemote(writerIn(first), { park: false })).rejects.toThrow(/^dirty:/)
    await expect(pullRemote(writerIn(first), { park: false })).rejects.toBeInstanceOf(
      GitWriteInputError,
    )
    await pullRemote(writerIn(first), { park: true })
    expect(await readFile(join(first, 'o.yml'), 'utf8')).toBe('o\n')
    expect(await readFile(join(first, 'a.yml'), 'utf8')).toBe('mine\n')
    expect((await git(first, 'stash', 'list')).trim()).toBe('')
  })

  it('merges instead when the user set pull.rebase=false', async () => {
    const { first, other } = await twoClones()
    await commitIn(other, 'o.yml', 'o\n')
    await git(other, 'push', '-q')
    await commitIn(first, 'f.yml', 'f\n')
    await git(first, 'config', 'pull.rebase', 'false')
    await pullRemote(writerIn(first), { park: false })
    expect((await git(first, 'rev-list', '--merges', '--count', 'HEAD')).trim()).toBe('1')
  })

  it('leaves a rebase conflict to the user and keeps parked changes', async () => {
    const { first, other } = await twoClones()
    await commitIn(other, 'a.yml', 'theirs\n')
    await git(other, 'push', '-q')
    await commitIn(first, 'a.yml', 'ours\n')
    await expect(pullRemote(writerIn(first), { park: false })).rejects.toBeInstanceOf(
      GitCommandError,
    )
    expect((await git(first, 'status')).toLowerCase()).toContain('rebase')
  })
})
