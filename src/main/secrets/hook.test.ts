import { execFileSync } from 'node:child_process'
import { chmod, mkdir, mkdtemp, readFile, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { HOOK_MARKER, HookService, hookScript, launcherScript } from './hook'

let repo: string
const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, encoding: 'utf8' })
const launcher = '/Users/me/Library/Application Support/Playwerk/bin/playwerk'

const service = (over: { platform?: NodeJS.Platform; root?: string | undefined } = {}) =>
  new HookService({
    getRoot: () => Promise.resolve('root' in over ? over.root : repo),
    ensureLauncher: () => Promise.resolve(launcher),
    ...(over.platform && { platform: over.platform }),
  })

beforeEach(async () => {
  repo = await mkdtemp(join(tmpdir(), 'playwerk-hook-'))
  git('init', '-q')
})

describe.skipIf(process.platform === 'win32')('the Git hook', () => {
  const hookFile = () => join(repo, '.git/hooks/pre-commit')

  it('is installed when there is none, as an executable script that calls the launcher', async () => {
    expect(await service().status()).toEqual({ status: 'none' })
    expect(await service().install()).toEqual({ status: 'ok' })
    expect(await service().status()).toEqual({ status: 'installed' })
    const text = await readFile(hookFile(), 'utf8')
    expect(text).toContain(HOOK_MARKER)
    expect(text).toContain(`LAUNCHER='${launcher}'`)
    expect((await stat(hookFile())).mode & 0o111).not.toBe(0)
  })

  it('never overwrites a hook of another kind, and says what to add to it', async () => {
    await mkdir(join(repo, '.git/hooks'), { recursive: true })
    await writeFile(hookFile(), '#!/bin/sh\necho my own hook\n')
    await chmod(hookFile(), 0o755)
    const status = await service().status()
    expect(status).toMatchObject({ status: 'other', framework: 'unknown' })
    expect(status.status === 'other' && status.snippet).toContain('scan --staged')

    expect(await service().install()).toMatchObject({ status: 'other' })
    expect(await readFile(hookFile(), 'utf8')).toBe('#!/bin/sh\necho my own hook\n')
    // And removing does not touch it either.
    expect(await service().remove()).toMatchObject({ status: 'other' })
    expect(await readFile(hookFile(), 'utf8')).toBe('#!/bin/sh\necho my own hook\n')
  })

  it('knows the pre-commit framework and Husky, and gives the matching snippet', async () => {
    await mkdir(join(repo, '.git/hooks'), { recursive: true })
    await writeFile(hookFile(), '#!/bin/sh\nexec pre-commit run\n')
    await writeFile(join(repo, '.pre-commit-config.yaml'), 'repos: []\n')
    const framework = await service().status()
    expect(framework).toMatchObject({ status: 'other', framework: 'pre-commit' })
    expect(framework.status === 'other' && framework.snippet).toContain('repo: local')

    git('config', 'core.hooksPath', '.husky')
    await mkdir(join(repo, '.husky'), { recursive: true })
    await writeFile(join(repo, '.husky/pre-commit'), 'npx lint-staged\n')
    await writeFile(join(repo, '.pre-commit-config.yaml'), '')
    // The Husky folder holds its own hook; the config file of the other framework is still there: it wins.
    expect((await service().status()).status).toBe('other')
  })

  it('is removed again when it is ours, and removing nothing is fine', async () => {
    expect(await service().remove()).toEqual({ status: 'ok' })
    await service().install()
    expect(await service().remove()).toEqual({ status: 'ok' })
    expect(await service().status()).toEqual({ status: 'none' })
  })

  it('has no hook outside a repository, and none on Windows', async () => {
    expect(await service({ root: undefined }).status()).toEqual({ status: 'not-git' })
    const outside = await mkdtemp(join(tmpdir(), 'playwerk-nogit-'))
    expect(await service({ root: outside }).status()).toEqual({ status: 'not-git' })
    expect(await service({ platform: 'win32' }).install()).toEqual({ status: 'unsupported' })
  })

  it('finds the hooks folder of a repository that sets its own (core.hooksPath)', async () => {
    git('config', 'core.hooksPath', 'my-hooks')
    expect(await service().install()).toEqual({ status: 'ok' })
    expect(await readFile(join(repo, 'my-hooks/pre-commit'), 'utf8')).toContain(HOOK_MARKER)
  })
})

describe('the scripts', () => {
  it('quote what they are given, also when it has spaces and quotes', () => {
    expect(hookScript("/a b/it's")).toContain("LAUNCHER='/a b/it'\\''s'")
    const script = launcherScript('/Applications/Play werk.app/x', "/p/o'k/cli.js")
    expect(script).toContain("exec '/Applications/Play werk.app/x' '/p/o'\\''k/cli.js' \"$@\"")
    expect(script).toContain('ELECTRON_RUN_AS_NODE=1')
  })
})
