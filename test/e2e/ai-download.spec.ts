import { createHash, randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, launchApp, openProject, test } from './fixtures'
import { repoWith } from './git'

/*
 * The download of the AI model, in the real app: it starts by itself once, when the module
 * explorer is first opened, shows its progress, can be stopped and goes on from where it stopped,
 * and the model can be deleted in the settings. The files come from a small server of the test
 * (a manifest with its own sizes and checksums), never from the internet.
 */

const sha = (data: Buffer) => createHash('sha256').update(data).digest('hex')

async function fakeModel() {
  const files = {
    'onnx/model.onnx': randomBytes(600_000),
    'tokenizer.json': randomBytes(100_000),
  }
  let slow = false
  const server = createServer((request, response) => {
    const body = files[(request.url ?? '').replace(/^\//, '') as keyof typeof files]
    if (!body) return void response.writeHead(404).end()
    const match = /^bytes=(\d+)-/.exec(request.headers.range ?? '')
    const start = match ? Number(match[1]) : 0
    const slice = body.subarray(start)
    response.writeHead(start > 0 ? 206 : 200, { 'content-length': slice.length })
    // Slowly in pieces, so that the progress can be seen and the download stopped.
    let sent = 0
    const next = () => {
      if (response.destroyed) return
      if (sent >= slice.length) return void response.end()
      response.write(slice.subarray(sent, sent + 50_000))
      sent += 50_000
      setTimeout(next, slow ? 150 : 0)
    }
    next()
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = (server.address() as { port: number }).port
  const manifest = {
    id: 'fake-model',
    baseUrl: `http://127.0.0.1:${port}`,
    license: 'MIT',
    dimension: 4,
    files: Object.entries(files).map(([path, data]) => ({
      path,
      bytes: data.length,
      sha256: sha(data),
    })),
  }
  const dir = await mkdtemp(join(tmpdir(), 'playwerk-e2e-aimodel-'))
  const manifestFile = join(dir, 'manifest.json')
  await writeFile(manifestFile, JSON.stringify(manifest))
  return { server, manifestFile, setSlow: (value: boolean) => (slow = value) }
}

test('the model is downloaded once by itself when the explorer is first opened, can be stopped and resumed, and deleted', async () => {
  test.setTimeout(120_000)
  const { server, manifestFile, setSlow } = await fakeModel()
  const userData = await mkdtemp(join(tmpdir(), 'playwerk-e2e-ai-'))
  const modelDir = join(userData, 'ai-models', 'fake-model')
  const app = await launchApp(userData, { PLAYWERK_TEST_AI_MANIFEST: manifestFile })
  try {
    const page = await app.firstWindow()
    await page.waitForLoadState('domcontentloaded')
    await openProject(page, await repoWith({ 'site.yml': '- hosts: all\n  tasks: []\n' }))

    // Nothing is fetched before the explorer is opened: the settings only show that it is missing.
    await page.getByTestId('nav-settings').click()
    await page.getByTestId('settings-category-ai').click()
    await expect(page.getByTestId('ai-model')).toHaveAttribute('data-state', 'absent')
    expect(existsSync(join(modelDir, 'tokenizer.json'))).toBe(false)

    // The first opening starts the download (slowly, so that it can be watched and stopped).
    setSlow(true)
    await page.getByTestId('nav-modules').click()
    const banner = page.getByTestId('ai-banner')
    await expect(banner.getByTestId('ai-model')).toHaveAttribute('data-state', 'downloading')
    await expect(banner.getByTestId('ai-progress')).toBeVisible()
    await banner.getByTestId('ai-cancel').click()
    await expect(banner.getByTestId('ai-model')).toHaveAttribute('data-state', 'partial')

    // Opening the explorer again does not start it again; the banner offers to go on.
    await page.getByTestId('nav-settings').click()
    await page.getByTestId('settings-category-ai').click()
    await page.getByTestId('nav-modules').click()
    await expect(page.getByTestId('ai-banner').getByTestId('ai-model')).toHaveAttribute(
      'data-state',
      'partial',
    )
    setSlow(false)
    await page.getByTestId('ai-banner').getByTestId('ai-download').click()
    // Ready: the banner goes away, the files are there and checked.
    await expect(page.getByTestId('ai-banner')).toHaveCount(0, { timeout: 30_000 })
    expect(existsSync(join(modelDir, 'onnx/model.onnx'))).toBe(true)
    expect(existsSync(join(modelDir, 'tokenizer.json'))).toBe(true)

    // The settings say where it is, and delete it.
    await page.getByTestId('nav-settings').click()
    await page.getByTestId('settings-category-ai').click()
    await expect(page.getByTestId('ai-model')).toHaveAttribute('data-state', 'ready')
    await expect(page.getByTestId('ai-location')).toContainText('fake-model')
    page.once('dialog', (dialog) => void dialog.accept())
    await page.getByTestId('ai-delete').click()
    await expect(page.getByTestId('ai-model')).toHaveAttribute('data-state', 'absent')
    expect(existsSync(modelDir)).toBe(false)
  } finally {
    await app.close()
    server.close()
  }
})

test('with the AI search switched off nothing is downloaded when the explorer opens', async () => {
  test.setTimeout(60_000)
  const { server, manifestFile } = await fakeModel()
  const userData = await mkdtemp(join(tmpdir(), 'playwerk-e2e-ai-'))
  const app = await launchApp(userData, { PLAYWERK_TEST_AI_MANIFEST: manifestFile })
  try {
    const page = await app.firstWindow()
    await page.waitForLoadState('domcontentloaded')
    await openProject(page, await repoWith({ 'site.yml': '- hosts: all\n  tasks: []\n' }))
    await page.getByTestId('nav-settings').click()
    await page.getByTestId('settings-category-ai').click()
    // The box follows the saved setting, so it changes after the answer of the main process: click, then wait.
    await page.getByTestId('settings-ai-search').click()
    await expect(page.getByTestId('settings-ai-search')).not.toBeChecked()
    await page.getByTestId('nav-modules').click()
    await expect(page.getByTestId('modules-view')).toBeVisible()
    await expect(page.getByTestId('ai-banner')).toHaveCount(0)
    await page.getByTestId('nav-settings').click()
    await page.getByTestId('settings-category-ai').click()
    await expect(page.getByTestId('ai-model')).toHaveAttribute('data-state', 'absent')
  } finally {
    await app.close()
    server.close()
  }
})
