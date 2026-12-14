import { expect, test } from './fixtures'

/*
 * Scrollbars in the style of the app (M8-10): narrow, see-through track, a handle in the
 * colours of the tokens, in light and dark.
 */
test('the scrollbars of the app are narrow, with the colours of the tokens, in light and dark', async ({
  window: page,
}) => {
  await page.getByTestId('nav-settings').click()
  await expect(page.getByTestId('settings-content')).toBeVisible()

  const look = () =>
    page.getByTestId('settings-content').evaluate((element) => {
      const root = getComputedStyle(document.documentElement)
      return {
        width: getComputedStyle(element, '::-webkit-scrollbar').width,
        track: getComputedStyle(element, '::-webkit-scrollbar-track').backgroundColor,
        thumb: getComputedStyle(element, '::-webkit-scrollbar-thumb').backgroundColor,
        radius: getComputedStyle(element, '::-webkit-scrollbar-thumb').borderRadius,
        corner: getComputedStyle(element, '::-webkit-scrollbar-corner').backgroundColor,
        token: root.getPropertyValue('--scrollbar-thumb').trim(),
        dark: document.documentElement.classList.contains('dark'),
      }
    })

  // The dark colours: grey-blue at 35 % (#8b93a159).
  await page.evaluate(() => document.documentElement.classList.add('dark'))
  const dark = await look()
  expect(dark.dark).toBe(true)
  expect(dark.width).toBe('10px')
  expect(dark.track).toBe('rgba(0, 0, 0, 0)')
  expect(dark.corner).toBe('rgba(0, 0, 0, 0)')
  expect(dark.token).toBe('#8b93a159')
  expect(dark.thumb).toMatch(/^rgba\(139, 147, 161, 0\.3\d+\)$/)

  // Back to light: other colours at once, without a reload.
  await page.evaluate(() => document.documentElement.classList.remove('dark'))
  const light = await look()
  expect(light.width).toBe('10px')
  expect(light.token).toBe('#5b636e66')
  expect(light.thumb).toMatch(/^rgba\(91, 99, 110, 0\.4\d*\)$/)
  expect(light.thumb).not.toBe(dark.thumb)
})
