import { join } from 'node:path'
import { app, BrowserWindow } from 'electron'
import { mainWindowOptions } from './window-options'

// E2E tests run each app instance with its own userData folder. Never honoured in packaged builds.
const testUserDataDir = process.env['PLAYWERK_USER_DATA_DIR']
if (testUserDataDir && !app.isPackaged) {
  app.setPath('userData', testUserDataDir)
}

function createMainWindow(): BrowserWindow {
  const window = new BrowserWindow(mainWindowOptions(join(__dirname, '../preload/index.cjs')))

  window.once('ready-to-show', () => window.show())

  const devServerUrl = process.env['ELECTRON_RENDERER_URL']
  if (!app.isPackaged && devServerUrl) {
    void window.loadURL(devServerUrl)
  } else {
    void window.loadFile(join(__dirname, '../renderer/index.html'))
  }

  return window
}

void app.whenReady().then(() => {
  createMainWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createMainWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
