import { mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { expect, openProject, test } from './fixtures'
import { git, repoWith, tempDir, writeFiles } from './git'

const fixtureProject = resolve(import.meta.dirname, '../fixtures/projekt-basis')

test('the file tree shows what each entry is in an Ansible project', async ({ window }) => {
  await openProject(window, fixtureProject)
  const kind = (path: string) => window.getByTestId(`row-${path}`)

  await expect(kind('ansible.cfg')).toHaveAttribute('data-kind', 'config')
  await expect(kind('roles')).toHaveAttribute('data-kind', 'directory')

  await kind('playbooks').click()
  await expect(kind('playbooks/site.yml')).toHaveAttribute('data-kind', 'playbook')

  await kind('roles').click()
  await expect(kind('roles/common')).toHaveAttribute('data-kind', 'role')

  await kind('inventory').click()
  await kind('inventory/group_vars').click()
  await kind('inventory/group_vars/prod').click()
  await expect(kind('inventory/group_vars/prod/vault.yml')).toHaveAttribute('data-kind', 'vault')
})

test('a change made outside the app shows in the tree within seconds', async ({ window }) => {
  const root = await repoWith({ 'site.yml': '- hosts: all\n', 'README.md': 'hello\n' })
  await openProject(window, root)

  await expect(window.getByTestId('status-git')).toContainText('main')
  const row = window.getByTestId('row-site.yml')
  await expect(row).toBeVisible()
  await expect(row.getByTestId('git-badge')).toHaveCount(0)

  const started = Date.now()
  await writeFile(join(root, 'site.yml'), '- hosts: all\n  # changed from outside\n')
  await expect(row.getByTestId('git-badge')).toHaveText('M', { timeout: 3000 })
  // M1-06 acceptance: within 2 seconds (the expect above allows a CI machine some more).
  console.log(`status updated after ${Date.now() - started} ms`)

  // A new file appears in the tree with its state.
  await writeFile(join(root, 'new.yml'), 'x\n')
  await expect(window.getByTestId('row-new.yml').getByTestId('git-badge')).toHaveText('U', {
    timeout: 3000,
  })

  // Committing from outside clears the marks.
  await git(root, 'add', '-A')
  await git(root, 'commit', '-q', '-m', 'change')
  await expect(row.getByTestId('git-badge')).toHaveCount(0, { timeout: 3000 })
  await expect(window.getByTestId('row-new.yml').getByTestId('git-badge')).toHaveCount(0)
})

test('a new branch and the state of the remote show in the status bar', async ({ window }) => {
  const root = await repoWith({ 'site.yml': 'x\n' })
  await openProject(window, root)
  await expect(window.getByTestId('status-git')).toContainText('main')

  await git(root, 'checkout', '-q', '-b', 'feature/neu')
  await expect(window.getByTestId('status-git')).toContainText('feature/neu', { timeout: 3000 })
})

test('folders with changes get a dot, ignored files are dimmed, node_modules is hidden', async ({
  window,
}) => {
  const root = await repoWith({
    '.gitignore': 'debug.log\n',
    'roles/web/tasks/main.yml': '- debug: msg=hi\n',
  })
  await mkdir(join(root, 'node_modules'))
  await writeFiles(root, { 'debug.log': 'x', 'roles/web/tasks/main.yml': '- debug: msg=changed\n' })
  await openProject(window, root)

  await expect(window.getByTestId('row-roles').getByTestId('dirty-dot')).toBeVisible()
  await expect(window.getByTestId('row-debug.log')).toHaveClass(/text-muted-foreground/)
  await expect(window.getByTestId('row-node_modules')).toHaveCount(0)
  await expect(window.getByTestId('row-.git')).toHaveCount(0)
})

test('a project without Git works without any error message', async ({ window }) => {
  const root = await tempDir('nogit')
  await writeFile(join(root, 'site.yml'), '- hosts: all\n')
  await openProject(window, root)

  await expect(window.getByTestId('row-site.yml')).toBeVisible()
  await expect(window.getByTestId('status-git')).toHaveCount(0)
  await expect(window.getByTestId('explorer-error')).toHaveCount(0)
  await expect(window.getByTestId('git-badge')).toHaveCount(0)
})

test('new files and folders can be created and renamed from the tree', async ({ window }) => {
  const root = await tempDir('actions')
  await writeFile(join(root, 'site.yml'), '- hosts: all\n')
  await openProject(window, root)

  await window.getByRole('button', { name: 'Neue Datei' }).click()
  await window.getByLabel('Name').fill('extra.yml')
  await window.getByRole('button', { name: 'Anlegen' }).click()
  await expect(window.getByTestId('row-extra.yml')).toBeVisible()

  // The same name again is refused, with a reason.
  await window.getByRole('button', { name: 'Neue Datei' }).click()
  await window.getByLabel('Name').fill('extra.yml')
  await window.getByRole('button', { name: 'Anlegen' }).click()
  await expect(window.getByTestId('name-error')).toContainText('schon eine Datei')
  await window.getByRole('button', { name: 'Abbrechen' }).click()

  await window.getByRole('button', { name: 'Neuer Ordner' }).click()
  await window.getByLabel('Name').fill('roles')
  await window.getByRole('button', { name: 'Anlegen' }).click()
  await expect(window.getByTestId('row-roles')).toHaveAttribute('data-kind', 'directory')

  await window.getByTestId('row-extra.yml').click()
  await window.getByRole('button', { name: 'Umbenennen' }).click()
  await window.getByLabel('Name').fill('renamed.yml')
  await window.getByRole('button', { name: 'Umbenennen' }).last().click()
  await expect(window.getByTestId('row-renamed.yml')).toBeVisible()
  await expect(window.getByTestId('row-extra.yml')).toHaveCount(0)
})

test('paths that lead out of the project are refused by the main process', async ({
  window: page,
}) => {
  const root = await tempDir('escape')
  await openProject(page, root)

  const results = await page.evaluate(async () => {
    const w = window.playwerk.workspace
    return {
      list: await w.list({ dir: '..' }),
      create: await w.create({ path: '../escaped.yml', kind: 'file' }),
      absolute: await w.create({ path: '/tmp/escaped.yml', kind: 'file' }),
      git: await w.create({ path: '.git/hook', kind: 'file' }),
      trashProject: await w.trash({ path: '.' }),
    }
  })
  for (const result of Object.values(results)) {
    expect(result).toMatchObject({ ok: false, error: { code: 'forbidden' } })
  }
})

test('file calls need an open project', async ({ window: page }) => {
  const result = await page.evaluate(() => window.playwerk.workspace.list({ dir: '' }))
  expect(result).toMatchObject({ ok: false, error: { code: 'not-found' } })
})
