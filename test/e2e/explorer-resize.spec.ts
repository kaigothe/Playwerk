import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, launchApp, openProject, test } from './fixtures'
import { repoWith } from './git'

const widthOf = async (page: Page) =>
  Math.round((await page.getByTestId('explorer').boundingBox())!.width)

test('the width of the file explorer can be dragged, is kept after a restart and resets on a double click', async () => {
  test.setTimeout(90_000)
  const userData = await mkdtemp(join(tmpdir(), 'playwerk-e2e-resize-'))
  const root = await repoWith({ 'site.yml': 'a: 1\n' })

  let app = await launchApp(userData)
  try {
    let page = await app.firstWindow()
    await page.waitForLoadState('domcontentloaded')
    await openProject(page, root)
    expect(await widthOf(page)).toBe(248)

    // Dragging the right edge makes the explorer wider.
    const grip = page.getByTestId('explorer-resize')
    const box = (await grip.boundingBox())!
    const y = box.y + box.height / 2
    const x = box.x + box.width / 2
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + 80, y, { steps: 5 })
    await page.mouse.up()
    await expect.poll(() => widthOf(page)).toBeGreaterThan(300)

    // It cannot become narrower than 180 pixels.
    const box2 = (await grip.boundingBox())!
    await page.mouse.move(box2.x + box2.width / 2, y)
    await page.mouse.down()
    await page.mouse.move(10, y, { steps: 5 })
    await page.mouse.up()
    await expect.poll(() => widthOf(page)).toBe(180)

    // Make it wider again, then restart: the width stays.
    const box3 = (await grip.boundingBox())!
    await page.mouse.move(box3.x + box3.width / 2, y)
    await page.mouse.down()
    await page.mouse.move(box3.x + box3.width / 2 + 150, y, { steps: 5 })
    await page.mouse.up()
    await expect.poll(() => widthOf(page)).toBeGreaterThan(300)
    const kept = await widthOf(page)
    await app.close()

    app = await launchApp(userData)
    page = await app.firstWindow()
    await page.waitForLoadState('domcontentloaded')
    await openProject(page, root)
    await expect.poll(() => widthOf(page)).toBe(kept)

    // A double click on the edge brings back the standard width.
    await page.getByTestId('explorer-resize').dblclick()
    await expect.poll(() => widthOf(page)).toBe(248)
  } finally {
    await app.close().catch(() => undefined)
  }
})
