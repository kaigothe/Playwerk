import { existsSync } from 'node:fs'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { expect, launchApp, test } from './fixtures'
import { MEMORY_LIMIT_MB, measureAppMemory } from './memory'

/*
 * The process that runs the AI model, in the real app: it starts on the first request, the app
 * stays within its memory budget with the model loaded, and a crash of the process (killed from
 * outside) does not touch the app: the next request starts a new one. Needs the real model
 * (`npm run test:ai-model` fetches it into test/.cache/ai-model, or PLAYWERK_TEST_AI_MODEL_DIR).
 */
const modelDir =
  process.env['PLAYWERK_TEST_AI_MODEL_DIR'] ?? resolve(import.meta.dirname, '../.cache/ai-model')
const hasModel =
  existsSync(join(modelDir, 'onnx/model.onnx')) && existsSync(join(modelDir, 'tokenizer.json'))

test.skip(!hasModel, 'the AI model is not on disk (npm run test:ai-model)')

test('the model process starts on demand, stays in the memory budget and is replaced after a crash', async () => {
  test.setTimeout(180_000)
  const userData = await mkdtemp(join(tmpdir(), 'playwerk-e2e-ai-'))
  const app = await launchApp(userData, { PLAYWERK_TEST_AI_MODEL_DIR: modelDir })
  try {
    const page = await app.firstWindow()
    await page.waitForLoadState('domcontentloaded')
    const selfTest = () =>
      page.evaluate(async () => {
        const result = await window.playwerk.ai.selfTest()
        return result.ok ? result.value : { status: 'error' as const }
      })

    // Nothing runs before the first request.
    const processes = () =>
      app.evaluate(({ app: electronApp }) =>
        electronApp.getAppMetrics().map((metric) => ({ type: metric.type, name: metric.name })),
      )
    expect((await processes()).some((p) => p.name === 'Playwerk AI')).toBe(false)

    const first = await selfTest()
    expect(first).toMatchObject({ status: 'ok', dimension: 384 })
    if (first.status !== 'ok') return
    expect((await processes()).some((p) => p.name === 'Playwerk AI')).toBe(true)

    // The whole app with the model in memory stays within the budget.
    const memory = await measureAppMemory(app)
    test.info().annotations.push({ type: 'ai-memory-mb', description: String(memory.totalMb) })
    console.log('ai memory MB', memory.totalMb, JSON.stringify(memory.processes))
    // Linux counts shared pages once per process, so there the figure is only reported (as in the other memory tests).
    if (process.platform === 'darwin') expect(memory.totalMb).toBeLessThan(MEMORY_LIMIT_MB)

    // Kill the process from outside: the app goes on, the next request starts a new process.
    process.kill(first.pid!, 'SIGKILL')
    await expect
      .poll(async () => (await processes()).some((p) => p.name === 'Playwerk AI'), {
        timeout: 15_000,
      })
      .toBe(false)
    await expect(page.locator('body')).toBeVisible()
    const second = await selfTest()
    expect(second).toMatchObject({ status: 'ok', dimension: 384 })
    if (second.status === 'ok') expect(second.pid).not.toBe(first.pid)
  } finally {
    await app.close()
  }
})
