import { resolve } from 'node:path'
import { expect, openProject, test } from './fixtures'

const fixture = resolve(import.meta.dirname, '../fixtures/projekt-praezedenz')

test('the header chooses the server and opens the Run area in check or run mode', async ({
  window: page,
}) => {
  await openProject(page, fixture)
  const header = page.getByTestId('app-header')
  await expect(header.getByTestId('header-location')).toContainText('projekt-praezedenz')

  // The servers of the inventory are offered once it is read.
  const target = header.getByTestId('header-target')
  await expect(target.locator('option')).not.toHaveCount(1)
  const hosts = await target.locator('option').allTextContents()
  const host = hosts.find((name) => name !== 'allen Hosts' && name.length > 0)
  if (host === undefined) throw new Error('the header offers no server')
  await target.selectOption(host)

  await header.getByTestId('header-run').click()
  await expect(page.getByTestId('run-form')).toBeVisible()
  await expect(page.getByTestId('run-mode-run')).toBeChecked()
  await expect(page.getByTestId('run-limit')).toHaveValue(host)

  await header.getByTestId('header-check').click()
  await expect(page.getByTestId('run-mode-check')).toBeChecked()

  // The form's limit and the header are one value.
  await page.getByTestId('run-limit').selectOption('')
  await expect(target).toHaveValue('')
})

test('areas that are not built yet say so', async ({ window: page }) => {
  for (const [id, name] of [
    ['modules', 'Module'],
    ['builder', 'Baukasten'],
    ['vault', 'Vault'],
  ] as const) {
    await page.getByTestId(`nav-${id}`).click()
    const view = page.getByTestId(`planned-${id}`)
    await expect(view.getByRole('heading', { name })).toBeVisible()
    await expect(view.getByText('Soll gebaut werden')).toBeVisible()
  }
})
