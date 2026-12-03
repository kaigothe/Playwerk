import { describe, expect, it } from 'vitest'
import { restoreBounds } from './window-state'

const display = { x: 0, y: 0, width: 1920, height: 1080 }
const fallback = { width: 1280, height: 800 }

describe('restoreBounds', () => {
  it('uses the default size when nothing is saved', () => {
    expect(restoreBounds(undefined, [display], fallback)).toEqual({ ...fallback, maximized: false })
  })

  it('restores size, position and the maximised state', () => {
    expect(
      restoreBounds(
        { x: 100, y: 50, width: 1000, height: 700, maximized: true },
        [display],
        fallback,
      ),
    ).toEqual({ x: 100, y: 50, width: 1000, height: 700, maximized: true })
  })

  it('drops the position when its monitor is gone, but keeps the size', () => {
    const result = restoreBounds(
      { x: 3000, y: 100, width: 1000, height: 700, maximized: false },
      [display],
      fallback,
    )
    expect(result).toEqual({ width: 1000, height: 700, maximized: false })
  })

  it('keeps a position on a second monitor that is still there', () => {
    const second = { x: 1920, y: 0, width: 1920, height: 1080 }
    expect(
      restoreBounds(
        { x: 2000, y: 0, width: 800, height: 600, maximized: false },
        [display, second],
        fallback,
      ),
    ).toMatchObject({ x: 2000, y: 0 })
  })

  it('needs a real part of the window on the display, not a corner', () => {
    expect(
      restoreBounds(
        { x: 1900, y: 1060, width: 800, height: 600, maximized: false },
        [display],
        fallback,
      ),
    ).not.toHaveProperty('x')
  })

  it('limits the size to the largest display', () => {
    expect(
      restoreBounds(
        { x: 0, y: 0, width: 5000, height: 4000, maximized: false },
        [display],
        fallback,
      ),
    ).toMatchObject({ width: 1920, height: 1080 })
  })

  it('lets a position without coordinates through as size only', () => {
    expect(
      restoreBounds({ width: 900, height: 700, maximized: false }, [display], fallback),
    ).toEqual({
      width: 900,
      height: 700,
      maximized: false,
    })
  })
})
