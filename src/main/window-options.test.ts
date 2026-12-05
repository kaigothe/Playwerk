import { describe, expect, it } from 'vitest'
import { DAY, NIGHT, mainWindowOptions, windowBackground } from './window-options'

describe('mainWindowOptions', () => {
  const options = mainWindowOptions('/app/preload/index.cjs')

  it('keeps the renderer isolated from Node.js', () => {
    expect(options.webPreferences).toMatchObject({
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
    })
  })

  it('disables middle-click (auxclick) navigation', () => {
    expect(options.webPreferences?.disableBlinkFeatures).toBe('Auxclick')
  })

  it('uses the given preload script', () => {
    expect(options.webPreferences?.preload).toBe('/app/preload/index.cjs')
  })

  it('waits for the first paint before showing the window', () => {
    expect(options.show).toBe(false)
  })
})

describe('window icon', () => {
  it('is set when given, and left out otherwise', () => {
    expect(mainWindowOptions('/p').icon).toBeUndefined()
    expect(mainWindowOptions('/p', '/app/icon.png').icon).toBe('/app/icon.png')
  })
})

describe('window background', () => {
  it('follows the theme and defaults to dark', () => {
    expect(windowBackground('dark')).toBe(NIGHT)
    expect(windowBackground('light')).toBe(DAY)
    expect(mainWindowOptions('/p').backgroundColor).toBe(NIGHT)
    expect(mainWindowOptions('/p', undefined, 'light').backgroundColor).toBe(DAY)
  })
})
