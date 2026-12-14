import { useEffect, useState } from 'react'
import { clampSize } from '@renderer/lib/clamp-size'
import { useSettingsStore } from '@renderer/stores/settings-store'

type WidthSetting = 'explorerWidth' | 'builderPaletteWidth' | 'builderPropertiesWidth'

/**
 * The width of a panel that can be dragged: the saved value (a setting), shown within the limits
 * of the window, and kept while it is dragged; saved once at the end of the drag.
 * `maxFor` gets the width of the window and gives the widest the panel may be.
 */
export function useResizableWidth(
  setting: WidthSetting,
  defaultWidth: number,
  min: number,
  maxFor: (windowWidth: number) => number,
) {
  const stored = useSettingsStore((state) => state.settings?.[setting])
  const save = useSettingsStore((state) => state.update)
  const [dragWidth, setDragWidth] = useState<number>()
  const [windowWidth, setWindowWidth] = useState(window.innerWidth)
  useEffect(() => {
    const onResize = () => setWindowWidth(window.innerWidth)
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])
  const max = Math.max(min, maxFor(windowWidth))
  return {
    width: clampSize(dragWidth ?? stored ?? defaultWidth, min, max),
    min,
    max,
    defaultWidth,
    onChange: setDragWidth,
    onCommit: (size: number) => {
      setDragWidth(size)
      void save({ [setting]: size }).then(() => setDragWidth(undefined))
    },
  }
}
