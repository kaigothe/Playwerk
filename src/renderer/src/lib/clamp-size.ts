export const RESIZE_KEY_STEP = 16

/** Keeps `value` between `min` and `max` (the minimum wins in a tiny window), rounded to whole pixels. */
export function clampSize(value: number, min: number, max: number): number {
  return Math.round(Math.min(Math.max(value, min), Math.max(min, max)))
}
