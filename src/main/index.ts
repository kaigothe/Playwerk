import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { app, BrowserWindow, dialog, screen } from 'electron'
import { ipcImplementation, recordingService, terminalService } from './ipc/implementation'
import { log } from './log'
import { closeDatabase, getDatabase } from './db/service'
import { lspService } from './ipc/implementation'
import { registerIpc } from './ipc/register'
import { getSettings } from './settings/service'
import type { WindowBounds } from './settings/store'
import { restoreBounds } from './window-state'
import { applySecurityPolicy, enableGlobalSandbox } from './security'
import { isAppUrl, type AppLocation } from './security/urls'
import { applyNativeTheme } from './native-theme'
import { mainWindowOptions } from './window-options'
import appIcon from '../../build/icon.png?asset'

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
  const theme = settings?.get().theme ?? 'dark'
  applyNativeTheme(theme)
  const options = mainWindowOptions(join(__dirname, '../preload/index.cjs'), appIcon, theme)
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
  // The page refuses to unload while a file has unsaved changes (closing, reloading). Ask the
  // user: keep editing, or throw the changes away and leave.
  window.webContents.on('will-prevent-unload', (event) => {
    const german = (settings?.get().language ?? 'de') === 'de'
    const choice = dialog.showMessageBoxSync(window, {
      type: 'question',
      buttons: german
        ? ['Weiter bearbeiten', 'Änderungen verwerfen']
        : ['Keep editing', 'Discard changes'],
      defaultId: 0,
      cancelId: 0,
      message: german ? 'Es gibt ungespeicherte Änderungen.' : 'There are unsaved changes.',
      detail: german
        ? 'Wenn du jetzt schließt, gehen sie verloren.'
        : 'If you close now, they are lost.',
    })
    // preventDefault lets the unload go ahead.
    if (choice === 1) event.preventDefault()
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
  // Packaged apps get their icon from the bundle; when run from source the Dock would show Electron's.
  if (process.platform === 'darwin' && !app.isPackaged) app.dock?.setIcon(appIcon)
  applySecurityPolicy(location)
  // Open (and migrate or repair) the local database at start, so a problem shows up in the log early.
  try {
    getDatabase()
    void recordingService
      .cleanup()
      .catch((error: unknown) => log.warn('Cleaning up recordings failed', error))
  } catch (error) {
    log.error('Could not open the local database', error)
  }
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

// Close the SSH connections before the windows go (a clean goodbye to the servers).
app.on('before-quit', () => void terminalService.disconnect())

// The language server is a separate process: end it with the app.
app.on('will-quit', () => {
  void lspService.stop()
  closeDatabase()
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
