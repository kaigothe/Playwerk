import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, openProject, test } from './fixtures'
import { git, repoWith } from './git'

test('a folder with very many new files is one unticked line that can be left out of Git', async ({
  window: page,
}) => {
  test.setTimeout(90_000)
  const root = await repoWith({ 'site.yml': 'a\n' })
  await git(root, 'config', '--local', 'user.name', 'Test')
  await git(root, 'config', '--local', 'user.email', 'test@example.com')
  // 300 generated files, like a local collection cache, and one real change.
  await mkdir(join(root, '.ansible', 'collections', 'x'), { recursive: true })
  for (let i = 0; i < 300; i++) {
    await writeFile(join(root, '.ansible', 'collections', 'x', `f${i}.yml`), `n: ${i}\n`)
  }
  await writeFile(join(root, 'site.yml'), 'changed\n')

  await openProject(page, root)
  await page.getByTestId('nav-git').click()

  // One line for the folder, the real change as its own row, nothing of the folder ticked.
  await expect(page.getByTestId('bulk-row')).toHaveCount(1)
  await expect(page.getByTestId('bulk-count')).toContainText('300')
  await expect(page.getByTestId('change-row')).toHaveCount(1)
  await expect(page.getByTestId('bulk-check')).not.toBeChecked()

  // A commit takes only the ticked file.
  await page.getByTestId('commit-summary').fill('Nur das Playbook')
  await expect(page.getByTestId('commit-button')).toBeEnabled()
  await page.getByTestId('commit-button').click()
  await expect.poll(async () => (await git(root, 'ls-files')).trim()).toBe('site.yml')

  // The folder can be opened (a hundred files at most) and left out of Git for good.
  await page.getByTestId('bulk-toggle').click()
  await expect(page.getByTestId('bulk-row').getByTestId('change-row')).toHaveCount(100)
  await page.getByTestId('bulk-ignore').click()
  await expect(page.getByTestId('bulk-row')).toHaveCount(0)
  expect(await readFile(join(root, '.gitignore'), 'utf8')).toContain('/.ansible')
  expect((await git(root, 'status', '--porcelain')).trim()).toBe('?? .gitignore')
})
