import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { app, BrowserWindow, screen } from 'electron'
import { ipcImplementation } from './ipc/implementation'
import { log } from './log'
import { registerIpc } from './ipc/register'
import { getSettings } from './settings/service'
import type { WindowBounds } from './settings/store'
import { restoreBounds } from './window-state'
import { applySecurityPolicy, enableGlobalSandbox } from './security'
import { isAppUrl, type AppLocation } from './security/urls'
import { mainWindowOptions } from './window-options'

// E2E tests run each app instance with its own userData folder. Never honoured in packaged builds.
const testUserDataDir = process.env['PLAYWERK_USER_DATA_DIR']
if (testUserDataDir && !app.isPackaged) {
  app.setPath('userData', testUserDataDir)
}

const rendererFile = join(__dirname, '../renderer/index.html')
const location: AppLocation = {
  devServerUrl: app.isPackaged ? undefined : process.env['ELECTRON_RENDERER_URL'],
  rendererFileUrl: pathToFileURL(rendererFile).href,
}

enableGlobalSandbox()

/** Saves size, position and maximised state while the window changes, and when it closes. */
function rememberBounds(
  window: BrowserWindow,
  save: (bounds: WindowBounds, sync: boolean) => void,
): void {
  let timer: NodeJS.Timeout | undefined
  const snapshot = (sync = false) => {
    const maximized = window.isMaximized()
    // The normal bounds are saved even while maximised, so un-maximising returns to them.
    const { x, y, width, height } = window.getNormalBounds()
    save({ x, y, width, height, maximized }, sync)
  }
  const later = () => {
    clearTimeout(timer)
    timer = setTimeout(snapshot, 500)
  }
  window.on('resize', later)
  window.on('move', later)
  window.on('maximize', later)
  window.on('unmaximize', later)
  window.on('close', () => {
    clearTimeout(timer)
    snapshot(true)
  })
}

async function createMainWindow(): Promise<BrowserWindow> {
  // Without readable settings the window still opens, with the defaults.
  const settings = await getSettings().catch((error: unknown) => {
    log.error('Could not read the settings', error)
    return undefined
  })
  const options = mainWindowOptions(join(__dirname, '../preload/index.cjs'))
  const bounds = restoreBounds(
    settings?.get().windowBounds,
    screen.getAllDisplays().map((display) => display.workArea),
    { width: options.width ?? 1280, height: options.height ?? 800 },
  )
  const window = new BrowserWindow({
    ...options,
    ...(bounds.x !== undefined && bounds.y !== undefined && { x: bounds.x, y: bounds.y }),
    width: bounds.width,
    height: bounds.height,
  })
  if (bounds.maximized) window.maximize()
  rememberBounds(window, (saved, sync) => {
    if (!settings) return
    if (sync) settings.updateSync({ windowBounds: saved })
    else void settings.update({ windowBounds: saved })
  })

  window.once('ready-to-show', () => window.show())

  if (location.devServerUrl) {
    void window.loadURL(location.devServerUrl)
  } else {
    void window.loadFile(rendererFile)
  }

  return window
}

void app.whenReady().then(() => {
  applySecurityPolicy(location)
  registerIpc(ipcImplementation, (event) => {
    const url = event.senderFrame?.url
    return url !== undefined && isAppUrl(url, location)
  })
  void createMainWindow().catch((error: unknown) => log.error('Could not create the window', error))

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      void createMainWindow().catch((error: unknown) =>
        log.error('Could not create the window', error),
      )
    }
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
