import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'
import { expect, openProject, test } from './fixtures'

const fixture = resolve(import.meta.dirname, '../fixtures/projekt-fehler')
const has = (command: string) => {
  try {
    execFileSync(command, ['--version'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}

test.skip(
  !(has('ansible-lint') && has('ansible-playbook')) && !process.env['CI'],
  'ansible-lint is not installed',
)

test('a lint finding opens the file at its line, with a marker in the text', async ({
  window: page,
}) => {
  test.setTimeout(180_000)
  await openProject(page, fixture)
  await page.getByRole('button', { name: 'Ausführen' }).click()
  await page.getByTestId('run-tab-check').click()
  await page.getByTestId('lint-run').click()

  const finding = page
    .getByTestId('finding')
    .filter({ hasText: 'playbooks/lint-fehler.yml:5' })
    .filter({ hasText: 'fqcn[action-core]' })
  await expect(finding).toBeVisible({ timeout: 150_000 })
  await expect(finding.getByTestId('finding-doc')).toBeVisible()
  await finding.getByTestId('finding-open').click()

  await expect(page.getByTestId('monaco')).toBeVisible()
  await expect(page.getByTestId('tab-playbooks/lint-fehler.yml')).toBeVisible()
  await expect(page.getByTestId('editor-position')).toHaveText(/^5:7$/)
  // The finding is also marked in the text.
  await expect(
    page.locator('.monaco-editor .squiggly-error, .monaco-editor .squiggly-warning').first(),
  ).toBeVisible()
})

test('a syntax error is listed with its file and line and opens there', async ({
  window: page,
}) => {
  test.setTimeout(120_000)
  await openProject(page, fixture)
  await page.getByRole('button', { name: 'Ausführen' }).click()
  await page.getByTestId('run-tab-check').click()
  await page.getByTestId('syntax-playbook').selectOption('playbooks/syntax-fehler.yml')
  await page.getByTestId('syntax-run').click()

  const finding = page.getByTestId('syntax-findings').getByTestId('finding')
  await expect(finding).toHaveCount(1, { timeout: 90_000 })
  await expect(finding).toContainText('playbooks/syntax-fehler.yml:4')
  await finding.getByTestId('finding-open').click()
  await expect(page.getByTestId('editor-position')).toHaveText(/^4:7$/)

  // A good playbook passes.
  await page.getByRole('button', { name: 'Ausführen' }).click()
  await page.getByTestId('run-tab-check').click()
  await page.getByTestId('syntax-playbook').selectOption('playbooks/sauber.yml')
  await page.getByTestId('syntax-run').click()
  await expect(page.getByTestId('syntax-clean')).toBeVisible({ timeout: 90_000 })
})
