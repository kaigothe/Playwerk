import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, openProject, test } from './fixtures'
import { repoWith } from './git'

test('learning mode: off by default, then tours, glossary and the example project', async ({
  window: page,
}) => {
  const root = await repoWith({ 'site.yml': '- hosts: all\n' })
  await openProject(page, root)
  await expect(page.getByTestId('learn-toggle')).toHaveCount(0)

  await page.getByTestId('nav-settings').click()
  await page.getByTestId('settings-learn-mode').check()
  await page.getByTestId('learn-toggle').click()
  await expect(page.getByTestId('learn-glossary')).toContainText('Idempotent')

  // Every tour runs through to its last step and ends there.
  for (const id of ['first-playbook', 'value-origin', 'safe-production']) {
    await page.getByTestId(`tour-${id}`).click()
    const runner = page.getByTestId('tour-runner')
    await expect(runner).toBeVisible()
    const count = Number(/von (\d+)/.exec((await runner.textContent()) ?? '')?.[1])
    expect(count).toBeGreaterThan(2)
    for (let step = 1; step < count; step++) {
      await page.getByTestId('tour-next').click()
      await expect(runner).toHaveAttribute('data-step', String(step))
    }
    await expect(page.getByTestId('tour-next')).toHaveText('Fertig')
    await page.getByTestId('tour-next').click()
    await expect(runner).toHaveCount(0)
  }
})

test('learning mode: the first tour opens a copy of the example project', async ({
  window: page,
  userDataDir,
}) => {
  const root = await repoWith({ 'site.yml': '- hosts: all\n' })
  await openProject(page, root)
  await page.getByTestId('nav-settings').click()
  await page.getByTestId('settings-learn-mode').check()
  await page.getByTestId('learn-toggle').click()
  await page.getByTestId('tour-first-playbook').click()
  await page.getByTestId('tour-open-example').click()
  await expect(page.getByTestId('tour-open-example')).toBeEnabled()
  const copy = join(userDataDir, 'examples', 'Playwerk-Beispielprojekt')
  await expect
    .poll(() => readFile(join(copy, 'inventory/hosts.yml'), 'utf8').catch(() => ''))
    .toContain('ansible_connection: local')
  // The project is now the example: its playbook is in the file tree.
  await expect(page.getByTestId('row-01-erstes-playbook.yml')).toBeVisible()
  for (let i = 0; i < 5; i++) await page.getByTestId('tour-next').click()
  await expect(page.getByTestId('tour-step-title')).toContainText('idempotent')
  await page.getByTestId('tour-next').click()
  await expect(page.getByTestId('tour-runner')).toHaveCount(0)
})
