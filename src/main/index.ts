import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { app, BrowserWindow } from 'electron'
import { ipcImplementation } from './ipc/implementation'
import { registerIpc } from './ipc/register'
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

function createMainWindow(): BrowserWindow {
  const window = new BrowserWindow(mainWindowOptions(join(__dirname, '../preload/index.cjs')))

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
  createMainWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createMainWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
