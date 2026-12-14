import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { expect, launchApp, openProject, test } from './fixtures'
import { repoWith } from './git'

/*
 * The AI search of the module explorer in the real app, with the real model and the real
 * `ansible-doc`: the vectors of the modules are worked out in the background, then a request in
 * everyday language finds the module, marked as found by meaning; switched off, it is a search
 * by words again. Needs the model (`npm run test:ai-model`, or PLAYWERK_TEST_AI_MODEL_DIR).
 */
const modelDir =
  process.env['PLAYWERK_TEST_AI_MODEL_DIR'] ?? resolve(import.meta.dirname, '../.cache/ai-model')
const hasModel =
  existsSync(join(modelDir, 'onnx/model.onnx')) && existsSync(join(modelDir, 'tokenizer.json'))
const hasDoc = (() => {
  try {
    execFileSync('ansible-doc', ['--version'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
})()

test.skip(!hasModel || (!hasDoc && !process.env['CI']), 'needs the AI model and ansible-doc')

test('a request in everyday language finds the module, marked as found by meaning; with the AI search off it is a search by words', async () => {
  // Reading all modules and working out their meaning takes minutes on a big Ansible installation.
  test.setTimeout(20 * 60_000)
  const userData = await mkdtemp(join(tmpdir(), 'playwerk-e2e-aisearch-'))
  const app = await launchApp(userData, { PLAYWERK_TEST_AI_MODEL_DIR: modelDir })
  try {
    const page = await app.firstWindow()
    await page.waitForLoadState('domcontentloaded')
    await openProject(page, await repoWith({ 'site.yml': '- hosts: all\n  tasks: []\n' }))
    await page.getByTestId('nav-modules').click()

    // The meaning of the modules is worked out in the background; the search by words works meanwhile.
    await page.getByTestId('modules-search').fill('copy')
    await expect(page.getByTestId('module-hit-ansible.builtin.copy')).toBeVisible({
      timeout: 10 * 60_000,
    })
    await expect(page.getByTestId('modules-ai')).toHaveAttribute('data-state', 'ready', {
      timeout: 15 * 60_000,
    })

    // By words: no mark.
    await expect(page.getByTestId('module-hit-ansible.builtin.copy')).toBeVisible()
    await expect(page.getByTestId('module-ai-ansible.builtin.copy')).toHaveCount(0)

    // In everyday language, German: the words find nothing, the meaning finds copy.
    await page.getByTestId('modules-search').fill('Datei auf Server kopieren')
    const copy = page.getByTestId('module-hit-ansible.builtin.copy')
    await expect(copy).toBeVisible({ timeout: 30_000 })
    await expect(page.getByTestId('module-ai-ansible.builtin.copy')).toBeVisible()
    // Among the first hits.
    const first = await page
      .getByTestId('modules-hits')
      .locator('button')
      .evaluateAll((buttons) => buttons.slice(0, 5).map((b) => b.getAttribute('data-testid')))
    expect(first).toContain('module-hit-ansible.builtin.copy')

    // Switched off: a search by words again, nothing more is said about the AI.
    await page.getByTestId('nav-settings').click()
    await page.getByTestId('settings-category-ai').click()
    // The box follows the saved setting, so it changes after the answer of the main process: click, then wait.
    await page.getByTestId('settings-ai-search').click()
    await expect(page.getByTestId('settings-ai-search')).not.toBeChecked()
    await page.getByTestId('nav-modules').click()
    await page.getByTestId('modules-search').fill('Datei auf Server kopieren')
    await expect(page.getByTestId('modules-ai')).toHaveCount(0)
    await expect(page.getByTestId('module-ai-ansible.builtin.copy')).toHaveCount(0)
    await expect(page.getByTestId('module-hit-ansible.builtin.copy')).toHaveCount(0)
  } finally {
    await app.close()
  }
})
