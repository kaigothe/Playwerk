import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { runCli } from './cli-core'

// Assembled from parts so that this file is not itself a finding.
const awsKey = ['AKIA', 'IOSFODNN7EXAMPLE'].join('')

let repo: string
const git = (...args: string[]) =>
  execFileSync(
    'git',
    ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args],
    {
      cwd: repo,
      encoding: 'utf8',
    },
  )
const put = async (path: string, text: string) => {
  await mkdir(join(repo, path, '..'), { recursive: true })
  await writeFile(join(repo, path), text)
}

beforeEach(async () => {
  repo = await mkdtemp(join(tmpdir(), 'playwerk-cli-'))
  git('init', '-q')
})

describe('playwerk scan --staged', () => {
  it('finds a secret that is staged, names file, line, rule and what to do, and exits 1', async () => {
    await put('vars.yml', `app: demo\naws_id: ${awsKey}\n`)
    git('add', 'vars.yml')
    const result = await runCli(['scan', '--staged'], repo)
    expect(result.exitCode).toBe(1)
    expect(result.stderr).toContain('vars.yml:2:9')
    expect(result.stderr).toContain('aws-access-key')
    expect(result.stderr).toContain('Encrypt the value with Ansible Vault')
    expect(result.stderr).toContain('.playwerk/secrets-ignore')
    // Not the secret itself.
    expect(result.stderr).not.toContain(awsKey)
  })

  it('exits 0 and says nothing when the staged files are clean', async () => {
    await put('vars.yml', 'app: demo\nport: 8080\n')
    git('add', 'vars.yml')
    expect(await runCli(['scan', '--staged'], repo)).toEqual({
      exitCode: 0,
      stdout: '',
      stderr: '',
    })
  })

  it('looks at what is staged, not at the working folder', async () => {
    await put('vars.yml', 'db_password: hunter2hunter\n')
    git('add', 'vars.yml')
    await put('vars.yml', 'db_password: "{{ vault_db_password }}"\n') // fixed after staging, but not staged
    expect((await runCli(['scan', '--staged'], repo)).exitCode).toBe(1)
    git('add', 'vars.yml')
    expect((await runCli(['scan', '--staged'], repo)).exitCode).toBe(0)
  })

  it('ignores files that are not staged, deleted files and binary files', async () => {
    await put('old.yml', 'db_password: hunter2hunter\n')
    git('add', 'old.yml')
    git('commit', '-q', '-m', 'old')
    git('rm', '-q', 'old.yml')
    await put('untracked.yml', 'db_password: hunter2hunter\n')
    await put('image.bin', 'db_password: hunter2hunter\0')
    git('add', 'image.bin')
    expect((await runCli(['scan', '--staged'], repo)).exitCode).toBe(0)
  })

  it('leaves out what an exception with a reason covers', async () => {
    await put('vars.yml', 'db_password: hunter2hunter\n')
    await put('.playwerk/secrets-ignore', 'vars.yml  ansible-secret-variable  example data\n')
    git('add', 'vars.yml')
    expect((await runCli(['scan', '--staged'], repo)).exitCode).toBe(0)
  })

  it('tells about a broken line of the exceptions file, and still scans', async () => {
    await put('vars.yml', 'db_password: hunter2hunter\n')
    await put('.playwerk/secrets-ignore', 'vars.yml ansible-secret-variable\n')
    git('add', 'vars.yml')
    const result = await runCli(['scan', '--staged'], repo)
    expect(result.exitCode).toBe(1)
    expect(result.stderr).toMatch(/secrets-ignore, line 1/)
  })

  it('works from a folder inside the repository, and refuses outside one', async () => {
    await put('sub/vars.yml', 'db_password: hunter2hunter\n')
    git('add', 'sub/vars.yml')
    expect((await runCli(['scan', '--staged'], join(repo, 'sub'))).stderr).toContain(
      'sub/vars.yml:1',
    )
    const outside = await mkdtemp(join(tmpdir(), 'playwerk-nogit-'))
    expect((await runCli(['scan', '--staged'], outside)).exitCode).toBe(2)
  })
})

describe('playwerk scan <paths>', () => {
  it('scans files and folders, without .git, and with paths relative to the repository', async () => {
    await put('a/vars.yml', 'db_password: hunter2hunter\n')
    await put('b/ok.yml', 'x: 1\n')
    await put('.git/extra', 'token: abcdefghij\n')
    const all = await runCli(['scan'], repo)
    expect(all.exitCode).toBe(1)
    expect(all.stderr).toContain('a/vars.yml:1')
    expect(all.stderr).not.toContain('.git/extra')
    expect((await runCli(['scan', 'b'], repo)).exitCode).toBe(0)
    expect((await runCli(['scan', 'a/vars.yml'], repo)).exitCode).toBe(1)
  })

  it('refuses a path that is not there or outside the repository', async () => {
    expect((await runCli(['scan', 'nothing.yml'], repo)).exitCode).toBe(2)
    expect((await runCli(['scan', '..'], repo)).exitCode).toBe(2)
  })
})

describe('arguments', () => {
  it('prints the usage for help, and refuses what it does not know', async () => {
    expect((await runCli(['--help'], repo)).stdout).toContain('Usage: playwerk scan')
    expect((await runCli([], repo)).exitCode).toBe(2)
    expect((await runCli(['frobnicate'], repo)).exitCode).toBe(2)
    expect((await runCli(['scan', '--nope'], repo)).exitCode).toBe(2)
  })
})
