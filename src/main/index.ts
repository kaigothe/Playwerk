import { homedir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { app, BrowserWindow, dialog, Menu, powerMonitor, screen } from 'electron'
import {
  ipcImplementation,
  monitorService,
  onSettingsChanged,
  aiManager,
  aiSearchService,
  aiService,
  driftService,
  notifier,
  historyService,
  recordingService,
  terminalService,
} from './ipc/implementation'
import { appMenuLabels, appMenuTemplate, terminalMenu } from './app-menu'
import { MEASURE_INTERVAL_MS } from '@shared/monitor'
import { BackgroundScheduler } from './background/scheduler'
import { DRIFT_TICK_MS } from './drift/service'
import { createTray, trayLabels, type TrayController } from './background/tray'
import { applyAutostart } from './background/autostart-apply'
import { log } from './log'
import { ReloadLimiter, writeCrashReport, type CrashEntry } from './crash/reports'
import { closeDatabase, getDatabase } from './db/service'
import { lspService } from './ipc/implementation'
import { registerIpc } from './ipc/register'
import { getSettings } from './settings/service'
import type { StoredSettings, WindowBounds } from './settings/store'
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

/*
 * Background mode: with "run in tray" on, closing the last window leaves the app running as a
 * tray icon (measurements and checks go on); it quits from the tray menu. Without a tray the
 * app ends with its last window, as before.
 */
export const scheduler = new BackgroundScheduler(undefined, (name, error) =>
  log.error(`Background task ${name} failed`, error),
)
let tray: TrayController | undefined
let quitting = false
let mainWindow: BrowserWindow | undefined
let openedOnce = false

function showMainWindow(): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.show()
    mainWindow.focus()
    return
  }
  void createMainWindow().catch((error: unknown) => log.error('Could not create the window', error))
}

let connectedHosts: string[] = []
let menuLanguage: 'de' | 'en' = 'de'

/** The application menu with the Terminal menu: rebuilt when the connections or the language change. */
function buildAppMenu(): void {
  const terminal = terminalMenu(appMenuLabels(menuLanguage), connectedHosts, (host) => {
    void terminalService.disconnect(host)
  })
  Menu.setApplicationMenu(Menu.buildFromTemplate(appMenuTemplate(process.platform, terminal)))
}

function applyBackgroundSettings(settings: StoredSettings): void {
  if (settings.runInTray && !tray) {
    tray = createTray(join(__dirname, '../../build/icon.png'), trayLabels(settings.language), {
      onOpen: showMainWindow,
      onQuit: () => {
        quitting = true
        app.quit()
      },
      onPause: (paused) => scheduler.setPaused(paused),
      onNotification: (notification) => notifier.activate(notification),
    })
    tray?.setRecent(notifier.recent())
  } else if (!settings.runInTray && tray) {
    tray.destroy()
    tray = undefined
    scheduler.setPaused(false)
  }
  tray?.setLabels(trayLabels(settings.language))
  if (menuLanguage !== settings.language) {
    menuLanguage = settings.language
    buildAppMenu()
  }
  applyAutostart(settings.autostart && settings.runInTray)
}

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

const reloadLimiter = new ReloadLimiter()

/** Writes a local crash report (nothing is sent anywhere); a failure to write is only logged. */
async function noteCrash(entry: CrashEntry): Promise<void> {
  try {
    const path = await writeCrashReport(join(app.getPath('userData'), 'crash-reports'), entry, {
      version: app.getVersion(),
      electron: process.versions.electron,
      platform: process.platform,
      arch: process.arch,
      home: homedir(),
    })
    log.error(`Crash (${entry.kind}: ${entry.reason}); report written to ${path}`)
  } catch (error) {
    log.error('Could not write a crash report', error)
  }
}

app.on('child-process-gone', (_event, details) => {
  if (details.reason === 'clean-exit') return
  void noteCrash({
    kind: 'child-process',
    reason: details.reason,
    exitCode: details.exitCode,
    processType: `${details.type}${details.name ? ` ${details.name}` : ''}`,
  })
})

// An error nobody caught must not end the app or show Electron's raw error box: it is written to a
// local report and the app carries on (the next call of the failing part will show its own error).
process.on('uncaughtException', (error) => {
  void noteCrash({
    kind: 'uncaught-exception',
    reason: error.name,
    detail: error.stack ?? error.message,
  })
})
process.on('unhandledRejection', (reason) => {
  void noteCrash({
    kind: 'unhandled-rejection',
    reason: reason instanceof Error ? reason.name : 'rejection',
    detail: reason instanceof Error ? (reason.stack ?? reason.message) : String(reason),
  })
})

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

  // The window's page died (out of memory, a bug in the renderer): write a local report and show the
  // page again, a few times a minute at most, so the user is not left with an empty window.
  window.webContents.on('render-process-gone', (_event, details) => {
    if (details.reason === 'clean-exit') return
    void noteCrash({ kind: 'renderer', reason: details.reason, exitCode: details.exitCode })
    // Not inside the event itself: the browser process needs a moment to be ready for a new page.
    if (reloadLimiter.allow())
      setTimeout(() => {
        if (!window.isDestroyed()) window.webContents.reload()
      }, 300)
  })

  mainWindow = window
  window.on('closed', () => {
    if (mainWindow === window) mainWindow = undefined
  })
  // Started by autostart: stay in the tray until the user opens the window.
  const hidden = process.argv.includes('--hidden') && tray !== undefined && !openedOnce
  openedOnce = true
  window.once('ready-to-show', () => {
    if (!hidden) window.show()
  })

  if (location.devServerUrl) {
    void window.loadURL(location.devServerUrl)
  } else {
    void window.loadFile(rendererFile)
  }

  return window
}

// The window comes forward when a notification is chosen; the tray menu lists the last ones.
notifier.setBringForward(showMainWindow)
notifier.onChange((items) => tray?.setRecent(items))

void app.whenReady().then(() => {
  // Packaged apps get their icon from the bundle; when run from source the Dock would show Electron's.
  if (process.platform === 'darwin' && !app.isPackaged) app.dock?.setIcon(appIcon)
  applySecurityPolicy(location)
  // Open (and migrate or repair) the local database at start, so a problem shows up in the log early.
  try {
    getDatabase()
    historyService.abandonUnfinished()
    void historyService
      .prune()
      .catch((error: unknown) => log.warn('Pruning the run history failed', error))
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
  void getSettings()
    .then((store) => {
      menuLanguage = store.get().language
      applyBackgroundSettings(store.get())
      // The AI search: what the settings say, and what is on disk (the vectors of the modules follow from it).
      aiSearchService.setEnabled(store.get().aiSearch)
      void aiManager.refresh()
      onSettingsChanged(applyBackgroundSettings)
      // Every 5 minutes (and once at the start) the chosen servers are read for the load history.
      scheduler.register('monitor', MEASURE_INTERVAL_MS, () => monitorService.tick(), {
        runAtStart: true,
      })
      // Every 15 minutes the drift checks that are due run (a check has its own interval, at least 15 minutes).
      driftService.setPausedProbe(() => scheduler.paused)
      scheduler.register('drift', DRIFT_TICK_MS, () => driftService.tick())
      scheduler.start()
    })
    .catch((error: unknown) => log.error('Could not start background mode', error))
    .finally(() => {
      void createMainWindow().catch((error: unknown) =>
        log.error('Could not create the window', error),
      )
    })
  buildAppMenu()
  terminalService.onConnectionsChange((hosts) => {
    connectedHosts = hosts
    buildAppMenu()
  })
  powerMonitor.on('suspend', () => scheduler.setAsleep(true))
  powerMonitor.on('resume', () => scheduler.setAsleep(false))

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      void createMainWindow().catch((error: unknown) =>
        log.error('Could not create the window', error),
      )
    }
  })
})

// The language server is a separate process: end it with the app.
app.on('will-quit', () => {
  aiService.stop()
  void lspService.stop()
  closeDatabase()
})

app.on('before-quit', () => {
  quitting = true
  // Close the SSH connections before the windows go (a clean goodbye; in will-quit it crashed Electron on macOS).
  void terminalService.disconnect()
})

app.on('window-all-closed', () => {
  // In the tray the app goes on; otherwise it ends with the last window (macOS keeps it in the Dock).
  if (tray && !quitting) return
  if (process.platform !== 'darwin') app.quit()
})
