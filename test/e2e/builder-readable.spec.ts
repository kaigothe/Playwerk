import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, launchApp, openProject, test } from './fixtures'
import { repoWith } from './git'

/*
 * The palette and the properties of the Baukasten are readable (M8-07): the short name of a
 * module is never cut off, and a variable of a role shows its whole name and the start of its
 * value, in a window of the usual size and in the smallest one, with the file explorer open.
 */
const project = () =>
  repoWith({
    'site.yml':
      '- name: Web\n  hosts: all\n  tasks:\n    - name: Ping\n      ansible.builtin.ping:\n',
    'roles/nginx/tasks/main.yml': '- name: Install\n  ansible.builtin.ping:\n',
    'roles/nginx/defaults/main.yml':
      'nginx_ssl_certificate_path: /etc/ssl/certs/example.pem\nnginx_worker_processes_per_cpu_core_limit: 8\nnginx_port: 80\n',
  })

const notCut = async (page: Page, testId: string) => {
  const cut = await page
    .getByTestId(testId)
    .evaluateAll((elements) =>
      elements
        .filter((element) => element.scrollWidth > element.clientWidth)
        .map((element) => element.textContent),
    )
  expect(cut, `${testId} is cut off`).toEqual([])
}

for (const [width, height] of [
  [1280, 800],
  [900, 600],
] as const) {
  test(`names and values are readable in the palette and the properties (${width} x ${height})`, async ({
    app,
    window: page,
  }) => {
    test.setTimeout(120_000)
    await openProject(page, await project())
    await app.evaluate(
      ({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0]!.setContentSize(size.w, size.h),
      { w: width, h: height },
    )
    await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(width)
    await page.getByTestId('nav-builder').click()
    await expect(page.getByTestId('builder-area')).toBeVisible()
    await expect(page.getByTestId('explorer')).toBeVisible()

    // The palette: the short name of every module on the list, and the role, are whole.
    await expect(page.getByTestId('palette-entry').first()).toBeVisible()
    await notCut(page, 'palette-entry-name')
    await expect(
      page.locator('[data-testid="palette-entry"][data-module="ansible.builtin.copy"]'),
    ).toContainText('copy')

    // The properties of a role: the whole name of every offered variable, the start of the value.
    const role = page.locator('[data-testid="role-entry"][data-role="nginx"]')
    await expect(role).toContainText('1 Task', { timeout: 30_000 })
    await role.getByTestId('role-add').click()
    await expect(page.getByTestId('role-form')).toBeVisible()
    const offered = page.locator(
      '[data-testid="role-offered"][data-name="nginx_worker_processes_per_cpu_core_limit"]',
    )
    await expect(offered).toBeVisible()
    await notCut(page, 'role-offered-name')
    await expect(offered.getByTestId('role-offered-name')).toHaveText(
      'nginx_worker_processes_per_cpu_core_limit',
    )
    await expect(
      page
        .locator('[data-testid="role-offered"][data-name="nginx_ssl_certificate_path"]')
        .getByTestId('role-offered-value'),
    ).toHaveText('/etc/ssl/certs/example.pem')

    // A variable that is set: name above the field, the field over the whole width.
    await page
      .locator('[data-testid="role-offered"][data-name="nginx_ssl_certificate_path"]')
      .getByTestId('role-offered-take')
      .click()
    const set = page.locator(
      '[data-testid="role-variable"][data-name="nginx_ssl_certificate_path"]',
    )
    await expect(set.getByTestId('role-variable-value')).toHaveValue('/etc/ssl/certs/example.pem')
    const field = (await set.getByTestId('role-variable-value').boundingBox())!
    const column = (await page.getByTestId('builder-properties-column').boundingBox())!
    expect(field.width).toBeGreaterThanOrEqual(column.width - 48)
    await notCut(page, 'role-variable-name')
    await expect(page.getByTestId('role-new-value')).toBeVisible()
    expect((await page.getByTestId('role-new-value').boundingBox())!.width).toBeGreaterThanOrEqual(
      column.width - 48,
    )
  })
}

test('the columns of the Baukasten can be dragged; the widths stay after a restart and reset on a double click', async () => {
  test.setTimeout(120_000)
  const userData = await mkdtemp(join(tmpdir(), 'playwerk-e2e-builder-resize-'))
  const root = await project()
  let app = await launchApp(userData)
  try {
    let page = await app.firstWindow()
    await page.waitForLoadState('domcontentloaded')
    await openProject(page, root)
    // A wide window, so that the columns have room whatever size the machine gives the first window.
    await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0]!.setContentSize(1500, 900),
    )
    await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(1500)
    await page.getByTestId('nav-builder').click()
    await expect(page.getByTestId('builder-area')).toBeVisible()
    const widthOf = async (id: string) =>
      Math.round((await page.getByTestId(id).boundingBox())!.width)
    expect(await widthOf('builder-palette-column')).toBe(256)
    expect(await widthOf('builder-properties-column')).toBe(288)

    const drag = async (id: string, dx: number) => {
      const box = (await page.getByTestId(id).boundingBox())!
      const x = box.x + box.width / 2
      const y = box.y + box.height / 2
      await page.mouse.move(x, y)
      await page.mouse.down()
      await page.mouse.move(x + dx, y, { steps: 5 })
      await page.mouse.up()
    }
    await drag('builder-palette-resize', 60)
    await expect.poll(() => widthOf('builder-palette-column')).toBe(316)
    // The left edge of the properties: to the left is wider.
    await drag('builder-properties-resize', -40)
    await expect.poll(() => widthOf('builder-properties-column')).toBe(328)
    await expect
      .poll(async () => {
        const flow = await page.getByTestId('builder-flow').boundingBox()
        return flow ? flow.width : 0
      })
      .toBeGreaterThan(300)
    await app.close()

    app = await launchApp(userData)
    page = await app.firstWindow()
    await page.waitForLoadState('domcontentloaded')
    await openProject(page, root)
    await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0]!.setContentSize(1500, 900),
    )
    await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(1500)
    await page.getByTestId('nav-builder').click()
    await expect.poll(() => widthOf('builder-palette-column')).toBe(316)
    expect(await widthOf('builder-properties-column')).toBe(328)

    await page.getByTestId('builder-palette-resize').dblclick()
    await expect.poll(() => widthOf('builder-palette-column')).toBe(256)
    await page.getByTestId('builder-properties-resize').dblclick()
    await expect.poll(() => widthOf('builder-properties-column')).toBe(288)
  } finally {
    await app.close().catch(() => undefined)
  }
})
