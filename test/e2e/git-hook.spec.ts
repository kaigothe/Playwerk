import { execFileSync } from 'node:child_process'
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, openProject, test } from './fixtures'
import { git, repoWith } from './git'

test.skip(process.platform === 'win32', 'the hook is a shell script')

// Assembled from parts: this file is not itself a finding.
const awsKey = ['AKIA', 'IOSFODNN7EXAMPLE'].join('')

/** Runs `git commit` and says whether it went through, with what git printed. */
function commit(cwd: string, message: string): { ok: boolean; output: string } {
  try {
    const output = execFileSync(
      'git',
      [
        '-c',
        'user.name=Test',
        '-c',
        'user.email=t@example.com',
        '-c',
        'commit.gpgsign=false',
        'commit',
        '-m',
        message,
      ],
      { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
    )
    return { ok: true, output }
  } catch (error) {
    const failed = error as { stdout?: string; stderr?: string }
    return { ok: false, output: `${failed.stdout ?? ''}${failed.stderr ?? ''}` }
  }
}

async function openChecks(page: Page, root: string) {
  await openProject(page, root)
  await page.getByRole('button', { name: 'Ausführen' }).click()
  await page.getByTestId('run-tab-check').click()
}

test('the installed hook stops a commit with a secret and lets a clean one through', async ({
  window: page,
}) => {
  const root = await repoWith({ 'site.yml': '- hosts: all\n  tasks: []\n' })
  await openChecks(page, root)
  await expect(page.getByTestId('hook-block')).toHaveAttribute('data-status', 'none')
  await page.getByTestId('hook-install').click()
  await expect(page.getByTestId('hook-installed')).toBeVisible()
  expect(await readFile(join(root, '.git/hooks/pre-commit'), 'utf8')).toContain(
    'playwerk-secret-scan',
  )

  // A commit with a secret fails, and says what is wrong.
  await writeFile(join(root, 'vars.yml'), `app: demo\naws_id: ${awsKey}\n`)
  await git(root, 'add', 'vars.yml')
  const blocked = commit(root, 'add vars')
  expect(blocked.ok).toBe(false)
  expect(blocked.output).toContain('vars.yml:2')
  expect(blocked.output).toContain('aws-access-key')
  expect(blocked.output).not.toContain(awsKey)

  // The same file without the secret goes through.
  await writeFile(join(root, 'vars.yml'), 'app: demo\naws_id: "{{ aws_id }}"\n')
  await git(root, 'add', 'vars.yml')
  expect(commit(root, 'add vars').ok).toBe(true)

  // An exception with a reason lets a finding through.
  await writeFile(join(root, 'other.yml'), 'db_password: hunter2hunter\n')
  await git(root, 'add', 'other.yml')
  expect(commit(root, 'add other').ok).toBe(false)
  await mkdir(join(root, '.playwerk'), { recursive: true })
  await writeFile(
    join(root, '.playwerk/secrets-ignore'),
    'other.yml  ansible-secret-variable  example data\n',
  )
  await git(root, 'add', '.playwerk/secrets-ignore')
  expect(commit(root, 'add other with exception').ok).toBe(true)

  // And it can be removed again.
  await page.getByTestId('hook-remove').click()
  await expect(page.getByTestId('hook-block')).toHaveAttribute('data-status', 'none')
})

test('an existing hook is not overwritten: the app shows what to add to it', async ({
  window: page,
}) => {
  const root = await repoWith({ 'site.yml': '- hosts: all\n  tasks: []\n' })
  const mine = '#!/bin/sh\necho "my own hook"\n'
  await mkdir(join(root, '.git/hooks'), { recursive: true })
  await writeFile(join(root, '.git/hooks/pre-commit'), mine)
  await chmod(join(root, '.git/hooks/pre-commit'), 0o755)

  await openChecks(page, root)
  await expect(page.getByTestId('hook-other')).toBeVisible()
  await expect(page.getByTestId('hook-snippet')).toContainText('scan --staged')
  await expect(page.getByTestId('hook-install')).toHaveCount(0)
  expect(await readFile(join(root, '.git/hooks/pre-commit'), 'utf8')).toBe(mine)
})
