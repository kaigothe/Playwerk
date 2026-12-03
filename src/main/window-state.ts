import type { WindowBounds } from './settings/store'

export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

const MIN_VISIBLE = 100

function intersects(a: Rect, b: Rect): boolean {
  const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)
  const height = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y)
  return width >= MIN_VISIBLE && height >= MIN_VISIBLE
}

/**
 * The size and position to open the window with. A saved position is used only when the window
 * would still be reachable on one of the current displays (a monitor may have been unplugged);
 * otherwise only the size is kept and the system centres the window. The size is limited to the
 * largest display.
 */
export function restoreBounds(
  saved: WindowBounds | undefined,
  displays: Rect[],
  fallback: { width: number; height: number },
): { x?: number; y?: number; width: number; height: number; maximized: boolean } {
  if (!saved) return { ...fallback, maximized: false }

  const maxWidth = Math.max(...displays.map((display) => display.width), fallback.width)
  const maxHeight = Math.max(...displays.map((display) => display.height), fallback.height)
  const width = Math.min(saved.width, maxWidth)
  const height = Math.min(saved.height, maxHeight)

  const positioned =
    saved.x !== undefined &&
    saved.y !== undefined &&
    displays.some((display) => intersects({ x: saved.x!, y: saved.y!, width, height }, display))

  return {
    ...(positioned && { x: saved.x!, y: saved.y! }),
    width,
    height,
    maximized: saved.maximized,
  }
}
