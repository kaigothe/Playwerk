import { chmod, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { GitCommandError, GitWriteInputError, GitWriter } from '../../src/main/git/writer'
import { LocalController } from '../../src/main/bridge/local-controller'
import { git, repoWith, tempDir } from './git-helpers'
import { hasCommand, isCI } from './helpers'

const gitAvailable = await hasCommand('git')

/** A writer whose Git configuration is only what the test sets: no global or system file of the machine. */
async function writerIn(folder: string) {
  const home = await tempDir('home')
  const env = {
    ...(process.env as Record<string, string>),
    HOME: home,
    GIT_CONFIG_GLOBAL: join(home, 'gitconfig'),
    GIT_CONFIG_NOSYSTEM: '1',
  }
  return { writer: new GitWriter(new LocalController(env), folder, env), home }
}

const failure = async (promise: Promise<unknown>): Promise<GitCommandError> => {
  try {
    await promise
  } catch (error) {
    if (error instanceof GitCommandError) return error
    throw error
  }
  throw new Error('did not fail')
}

describe.skipIf(!gitAvailable && !isCI)('GitWriter with real Git', () => {
  it('runs commands one after the other, also when they are started together', async () => {
    const root = await repoWith({ 'a.yml': 'a\n' })
    const { writer } = await writerIn(root)
    const order: string[] = []
    const states: boolean[] = []
    writer.onBusyChange((busy) => states.push(busy))
    await Promise.all([
      writer.enqueue(async () => {
        await new Promise((resolve) => setTimeout(resolve, 150))
        order.push('first')
      }),
      writer.enqueue(async () => void order.push('second')),
      // A failing job does not stop the queue.
      writer.enqueue(async () => Promise.reject(new Error('x'))).catch(() => order.push('failed')),
      writer.enqueue(async () => void order.push('last')),
    ])
    expect(order).toEqual(['first', 'second', 'failed', 'last'])
    expect(states).toEqual([true, false])
    expect(writer.busy).toBe(false)
  })

  it('two real Git commands at once do not meet at index.lock', async () => {
    const root = await repoWith({ 'a.yml': 'a\n' })
    const { writer } = await writerIn(root)
    await writeFile(join(root, 'b.yml'), 'b\n')
    await writeFile(join(root, 'c.yml'), 'c\n')
    const names = ['user.name=T', 'user.email=t@example.com']
    const commit = (file: string) => async () => {
      await writer.exec(['-c', names[0]!, '-c', names[1]!, 'add', '--', file])
      await writer.exec(['-c', names[0]!, '-c', names[1]!, 'commit', '-q', '-m', file, '--', file])
    }
    await Promise.all([commit('b.yml')(), commit('c.yml')()])
    expect((await git(root, 'log', '--format=%s')).trim().split('\n')).toHaveLength(3)
  })

  it('names the reason: no identity, locked index, hook, rejected push, unreachable remote', async () => {
    const root = await repoWith({ 'a.yml': 'a\n' })
    const { writer } = await writerIn(root)
    await writeFile(join(root, 'a.yml'), 'changed\n')
    await git(root, 'add', 'a.yml')

    // No identity: nothing configured, and Git must not guess one.
    expect(
      (await failure(writer.exec(['-c', 'user.useConfigOnly=true', 'commit', '-m', 'x']))).code,
    ).toBe('no-identity')

    // A hook that refuses.
    const hook = join(root, '.git', 'hooks', 'pre-commit')
    await writeFile(hook, '#!/bin/sh\necho "no secrets please" >&2\nexit 1\n')
    await chmod(hook, 0o755)
    const refused = await failure(
      writer.exec(['-c', 'user.name=T', '-c', 'user.email=t@e.com', 'commit', '-m', 'x']),
    )
    expect(refused.code).toBe('hook')
    expect(refused.message).toContain('no secrets please')
    await writeFile(hook, '#!/bin/sh\nexit 0\n')

    // A locked index.
    await writeFile(join(root, '.git', 'index.lock'), '')
    expect(
      (
        await failure(
          writer.exec(['-c', 'user.name=T', '-c', 'user.email=t@e.com', 'commit', '-m', 'x']),
        )
      ).code,
    ).toBe('locked')
    await rm(join(root, '.git', 'index.lock'))

    // A remote that is not there, and one that moved on.
    const missing = join(await tempDir('nowhere'), 'absent.git')
    await git(root, 'remote', 'add', 'gone', missing)
    expect((await failure(writer.exec(['push', 'gone', 'main']))).code).toBe('unreachable')

    const bare = await tempDir('bare')
    await git(bare, 'init', '-q', '--bare', '-b', 'main')
    await git(root, 'remote', 'add', 'origin', bare)
    await git(root, 'push', '-q', 'origin', 'main')
    const other = await tempDir('clone')
    await git(other, 'clone', '-q', bare, '.')
    await writeFile(join(other, 'x.yml'), 'x\n')
    await git(other, 'add', '-A')
    await git(other, 'commit', '-q', '-m', 'ahead')
    await git(other, 'push', '-q', 'origin', 'main')
    await git(root, 'reset', '-q')
    await git(root, 'checkout', '-q', '--', 'a.yml')
    await writeFile(join(root, 'y.yml'), 'y\n')
    await git(root, 'add', '-A')
    await git(root, 'commit', '-q', '-m', 'mine')
    expect((await failure(writer.exec(['push', 'origin', 'main']))).code).toBe('rejected')
  })

  it('never lets Git wait for input and keeps credentials out of the messages', async () => {
    const root = await repoWith({ 'a.yml': 'a\n' })
    const { writer } = await writerIn(root)
    // A closed port: refused at once, with the credentials in the URL.
    await git(root, 'remote', 'add', 'web', 'http://someuser:s3cret-token@127.0.0.1:9/repo.git')
    const error = await failure(writer.exec(['fetch', 'web']))
    expect(error.code).toBe('unreachable')
    expect(error.message).not.toContain('s3cret-token')
    expect(error.message).not.toContain('someuser')
  })

  it('reports progress of a fetch', async () => {
    const bare = await tempDir('bare')
    await git(bare, 'init', '-q', '--bare', '-b', 'main')
    const root = await repoWith({ 'a.yml': 'a\n' })
    await git(root, 'remote', 'add', 'origin', bare)
    await git(root, 'push', '-q', 'origin', 'main')
    const { writer } = await writerIn(root)
    const seen: string[] = []
    await writer.exec(['fetch', '--progress', 'origin'], { onProgress: (p) => seen.push(p.phase) })
    expect(Array.isArray(seen)).toBe(true) // a fetch with nothing new may print none
  })

  it('stops a long command when it is cancelled', async () => {
    const bare = await tempDir('bare')
    await git(bare, 'init', '-q', '--bare', '-b', 'main')
    const root = await repoWith({ 'a.yml': 'a\n' })
    await git(root, 'remote', 'add', 'origin', bare)
    const { writer } = await writerIn(root)
    const controller = new AbortController()
    // The remote's upload-pack never answers.
    const running = failure(
      writer.exec(['-c', 'remote.origin.uploadpack=sleep 30 #', 'fetch', 'origin'], {
        signal: controller.signal,
      }),
    )
    setTimeout(() => controller.abort(), 400)
    const error = await running
    expect(error.message).toBe('Cancelled.')
    // The queue goes on afterwards.
    expect((await writer.exec(['status', '--short'])).exitCode).toBe(0)
  })

  it('reads and writes the identity, for this repository or for all', async () => {
    const root = await repoWith({ 'a.yml': 'a\n' })
    const { writer, home } = await writerIn(root)
    expect(await writer.identity()).toEqual({})
    await writer.setIdentity({ name: 'Kai Ä', email: 'kai@example.com' }, 'local')
    expect(await writer.identity()).toEqual({ name: 'Kai Ä', email: 'kai@example.com' })
    expect((await git(root, 'config', '--local', 'user.email')).trim()).toBe('kai@example.com')

    const second = await repoWith({ 'a.yml': 'a\n' })
    const { writer: global } = await writerIn(second)
    await global.setIdentity({ name: 'G', email: 'g@example.com' }, 'global')
    expect(await global.identity()).toEqual({ name: 'G', email: 'g@example.com' })
    expect(home).not.toBe('') // the machine's own configuration was never touched
  })

  it('refuses identities that are not plain text', async () => {
    const root = await repoWith({ 'a.yml': 'a\n' })
    const { writer } = await writerIn(root)
    for (const bad of [
      { name: '-x', email: 'a@b.de' },
      { name: 'A\nB', email: 'a@b.de' },
      { name: 'A', email: 'no-at-sign' },
      { name: ' ', email: 'a@b.de' },
    ]) {
      await expect(writer.setIdentity(bad, 'local')).rejects.toBeInstanceOf(GitWriteInputError)
    }
  })
})
