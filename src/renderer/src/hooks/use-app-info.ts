import { useEffect, useState } from 'react'
import type { AppInfo } from '@shared/app-info'
import { unwrap } from '@renderer/lib/ipc'

/** Loads the app's version facts once from the main process; undefined until they arrive. */
export function useAppInfo(): AppInfo | undefined {
  const [info, setInfo] = useState<AppInfo>()

  useEffect(() => {
    let active = true
    unwrap(window.playwerk.app.getInfo()).then(
      (value) => {
        if (active) setInfo(value)
      },
      (error: unknown) => console.error('Could not load app info', error),
    )
    return () => {
      active = false
    }
  }, [])

  return info
}
