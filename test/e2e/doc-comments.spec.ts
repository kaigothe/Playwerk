import type { Page } from '@playwright/test'
import { expect, openProject, test } from './fixtures'
import { repoWith } from './git'

/** Hovers over the first occurrence of `word` in the text of the editor. */
async function hoverOver(page: Page, word: string, nth = 0) {
  const lines = page.locator('.monaco-editor .view-lines .view-line')
  const line = lines.filter({ hasText: word }).nth(nth)
  const span = line.locator('span span', { hasText: word }).first()
  await span.hover()
}

const hoverWidget = (page: Page) => page.locator('.monaco-hover:not(.hidden)').first()

test('the documentation of a variable shows rendered on hover, and nothing in it runs', async ({
  window: page,
}) => {
  const root = await repoWith({
    'group_vars/all.yml': [
      '#| # Web port',
      '#| The port the **web server** listens on, see [the docs](https://example.com/docs).',
      '#| <script>window.__pwned = true</script>',
      '#| [click](javascript:window.__pwned=true)',
      'web_port: 80',
      '',
    ].join('\n'),
    'site.yml':
      '- hosts: localhost\n  tasks:\n    - ansible.builtin.debug:\n        msg: "{{ web_port }}"\n',
  })
  await openProject(page, root)
  await page.getByTestId('row-site.yml').click()
  await expect(page.locator('.monaco-editor')).toBeVisible()

  // Hover over the variable in the playbook: the documentation from another file shows, rendered.
  await expect(async () => {
    await hoverOver(page, 'web_port')
    await expect(hoverWidget(page)).toContainText('web server', { timeout: 5_000 })
  }).toPass({ timeout: 60_000 })
  const hover = hoverWidget(page)
  await expect(hover.locator('strong')).toContainText('web server')
  await expect(hover.locator('h1')).toContainText('Web port')
  await expect(hover).toContainText('group_vars/all.yml:5')

  // Markup in a comment is shown as text or left out, never executed; a javascript: link is no link.
  expect(await hover.locator('script').count()).toBe(0)
  const hrefs = await hover
    .locator('a')
    .evaluateAll((links) =>
      links.map((link) => link.getAttribute('data-href') ?? link.getAttribute('href') ?? ''),
    )
  expect(hrefs.filter((href) => href.toLowerCase().startsWith('javascript:'))).toEqual([])
  expect(
    await page.evaluate(() => (window as unknown as { __pwned?: boolean }).__pwned),
  ).toBeUndefined()
})

test('lines of documentation are shown quieter in the editor', async ({ window: page }) => {
  const root = await repoWith({ 'vars.yml': '#| Documented.\nname: demo\n' })
  await openProject(page, root)
  await page.getByTestId('row-vars.yml').click()
  await expect(page.locator('.monaco-editor .playwerk-doc-line').first()).toBeVisible()
})

test('a documentation block shows as rendered text, and its raw text opens for editing', async ({
  window: page,
}) => {
  const root = await repoWith({
    'vars.yml':
      'first: 1\n#| # Title\n#| Documented with **bold** text.\n#| <script>window.__pwned = true</script>\nname: demo\n',
  })
  await openProject(page, root)
  await page.getByTestId('row-vars.yml').click()
  await expect(page.locator('.monaco-editor')).toBeVisible()

  const block = page.getByTestId('doc-block')
  await expect(block).toBeVisible({ timeout: 30_000 })
  await expect(block.locator('strong')).toHaveText('bold')
  await expect(block.locator('h1')).toHaveText('Title')
  expect(await block.locator('script').count()).toBe(0)
  // The raw lines are out of the way while it is shown.
  await expect(page.locator('.monaco-editor .view-lines')).not.toContainText('Documented with')
  await expect(page.locator('.monaco-editor .view-lines')).toContainText('name: demo')

  // Clicking into the block opens the raw text; leaving it shows the rendered block again.
  await block.click({ force: true })
  await expect(page.getByTestId('doc-block')).toHaveCount(0)
  await expect(page.locator('.monaco-editor .view-lines')).toContainText('Documented with **bold**')
  await page.locator('.monaco-editor .view-line', { hasText: 'first: 1' }).click()
  await expect(page.getByTestId('doc-block')).toBeVisible()
  expect(
    await page.evaluate(() => (window as unknown as { __pwned?: boolean }).__pwned),
  ).toBeUndefined()
})

test('the Markdown of a documentation block is styled like in Xcode while it is text', async ({
  window: page,
}) => {
  const root = await repoWith({
    'vars.yml': [
      '#| # An h1 header',
      '#| ## An h2 header',
      '#| ### An h3 header',
      '#| Some *italic*, **bold** and `code`.',
      '#|  * this one',
      '#| > quoted',
      'name: demo',
      '',
    ].join('\n'),
  })
  await openProject(page, root)
  await page.getByTestId('row-vars.yml').click()
  await expect(page.locator('.monaco-editor')).toBeVisible()
  // The cursor starts on line 1, in the block: its text is shown, not the rendered block.

  const view = page.locator('.monaco-editor .view-lines')
  await expect(view.locator('.pw-md-h1')).toHaveText('An h1 header')
  await expect(view.locator('.pw-md-bold')).toHaveText('bold')
  await expect(view.locator('.pw-md-italic')).toHaveText('italic')
  await expect(view.locator('.pw-md-code')).toHaveText('code')
  // Monaco draws a line again now and then: check with retries, not once.
  await expect.poll(() => view.locator('.pw-md-marker').count()).toBeGreaterThanOrEqual(8)
  await expect(view.locator('.pw-md-h1')).toHaveCSS('font-weight', '700')
  // Headings are larger than the text around them.
  await expect(view.locator('.pw-md-h1')).toHaveCSS('font-size', /^(1[7-9]|2\d)(\.\d+)?px$/)
  await expect(view.locator('.pw-md-italic')).toHaveCSS('font-size', '13px')

  // The cursor sits where the click was, also on a line with larger text.
  await view.locator('.pw-md-h1').click({ position: { x: 5, y: 5 } })
  await page.keyboard.press('End')
  await page.keyboard.type('!')
  await expect(view.locator('.pw-md-h1').first()).toHaveText('An h1 header!')
})
