import { execFileSync } from 'node:child_process'
import { expect, openProject, test } from './fixtures'
import { repoWith } from './git'

const hasAnsible = (() => {
  try {
    execFileSync('ansible-playbook', ['--version'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
})()
test.skip(!hasAnsible && !process.env['CI'], 'ansible-playbook is not installed')

test('the Jinja playground evaluates an expression and a template, and completes filters', async ({
  window: page,
}) => {
  test.setTimeout(300_000)
  const root = await repoWith({ 'site.yml': '- hosts: all\n  tasks: []\n' })
  await openProject(page, root)
  await page.getByTestId('row-site.yml').click()
  await expect(page.locator('.monaco-editor')).toBeVisible()
  if ((await page.getByTestId('panel-open').count()) > 0)
    await page.getByTestId('panel-open').click()
  await page.getByTestId('panel-tab-jinja').click()

  // An expression, without a server: the value and its type.
  await page.getByTestId('jinja-input').fill('[3, 1, 2] | sort')
  await page.getByTestId('jinja-run').click()
  await expect(page.getByTestId('jinja-type')).toHaveText('Liste', { timeout: 120_000 })
  await expect(page.getByTestId('jinja-result')).toContainText('3')

  // A template with own values.
  await page.getByText('Eigene Variablen (YAML)').click()
  await page.getByTestId('jinja-extra').fill('name: Welt')
  await page.getByTestId('jinja-input').fill('Hallo {{ name }}!')
  await page.keyboard.press('ControlOrMeta+Enter')
  await expect(page.getByTestId('jinja-result')).toHaveText('Hallo Welt!', { timeout: 120_000 })

  // A mistake.
  await page.getByTestId('jinja-input').fill('{{ unbekannt }}')
  await page.getByTestId('jinja-run').click()
  await expect(page.getByTestId('jinja-problem')).toContainText('unbekannt', { timeout: 120_000 })

  // Completion of a filter after a pipe, from the module index (it needs a moment to be read).
  await page.getByTestId('jinja-input').fill("'abc' | upp")
  await expect(page.getByTestId('jinja-suggestion-upper')).toBeVisible({ timeout: 180_000 })
  await page.keyboard.press('Tab')
  await expect(page.getByTestId('jinja-input')).toHaveValue("'abc' | upper")

  // What worked is in the history.
  await page.getByText('Zuletzt ausprobiert').click()
  await expect(page.getByTestId('jinja-history')).toContainText('[3, 1, 2] | sort')
})
