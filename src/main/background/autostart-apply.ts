import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { app } from 'electron'
import { log } from '../log'
import { AUTOSTART_FILE, autostartDir, desktopEntry } from './autostart'

/** Switches start at login on or off for this system. Only a packaged app starts itself. */
export function applyAutostart(enabled: boolean): void {
  if (!app.isPackaged) return
  try {
    if (process.platform === 'linux') {
      const dir = autostartDir()
      const file = join(dir, AUTOSTART_FILE)
      if (enabled) {
        mkdirSync(dir, { recursive: true })
        writeFileSync(file, desktopEntry(process.env['APPIMAGE'] ?? process.execPath))
      } else rmSync(file, { force: true })
    } else {
      app.setLoginItemSettings({ openAtLogin: enabled, args: ['--hidden'] })
    }
  } catch (error) {
    log.warn('Could not change autostart', error)
  }
}
