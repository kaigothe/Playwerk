import { cp, mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { expect, openProject, test } from './fixtures'
import { tempDir } from './git'

const fixture = resolve(import.meta.dirname, '../fixtures/projekt-praezedenz')

test('the inventory can be shown as one table of servers, with the groups of each', async ({
  window: page,
}) => {
  await openProject(page, fixture)
  await page.getByRole('button', { name: 'Inventar' }).click()
  // The tree is the default.
  await expect(page.getByTestId('inv-group-web')).toBeVisible()

  await page.getByTestId('inventory-layout-list').click()
  await expect(page.getByTestId('inventory-table')).toBeVisible()
  const web1 = page.getByTestId('host-row-web-1')
  await expect(web1).toContainText('web')
  await expect(web1).toContainText('app')
  await expect(page.getByTestId('inv-group-web')).toHaveCount(0)

  // A click selects the server; the detail beside the table shows it.
  await web1.click()
  await expect(page.getByTestId('inventory-detail')).toContainText('web-1')

  // The search narrows the table.
  await page.getByTestId('inventory-search').fill('web-2')
  await expect(page.getByTestId('host-row-web-2')).toBeVisible()
  await expect(page.getByTestId('host-row-web-1')).toHaveCount(0)

  // And back to the tree.
  await page.getByTestId('inventory-layout-tree').click()
  await expect(page.getByTestId('inv-group-web')).toBeVisible()
})

test('the colour of an environment is really drawn, not only named in the markup', async ({
  window: page,
}) => {
  const root = await tempDir('env-colour')
  await cp(fixture, root, { recursive: true })
  await mkdir(join(root, '.playwerk'), { recursive: true })
  await writeFile(
    join(root, '.playwerk/project.json'),
    JSON.stringify({
      version: 1,
      environments: [{ name: 'produktion', groups: ['zeta'], color: 'red', protection: 'high' }],
    }),
  )
  await openProject(page, root)
  await page.getByRole('button', { name: 'Inventar' }).click()
  await page.getByTestId('inventory-layout-list').click()

  // The chip has its own colour, not the colour of the text around it.
  const chip = page.getByTestId('list-env-web-2')
  await expect(chip).toBeVisible()
  const [chipColor, textColor] = await Promise.all([
    chip.evaluate((element) => getComputedStyle(element).color),
    page.getByTestId('host-row-web-2').evaluate((element) => getComputedStyle(element).color),
  ])
  expect(chipColor).not.toBe(textColor)

  // The frame around the window of a protected host has a visible border colour.
  await page.getByTestId('host-row-web-2').click()
  const frame = page.getByTestId('environment-frame')
  await expect(frame).toHaveAttribute('data-color', 'red')
  const border = await frame.evaluate((element) => getComputedStyle(element).borderTopColor)
  expect(border).not.toBe(await page.evaluate(() => getComputedStyle(document.body).borderTopColor))
})
