import { app, session, shell, type WebContents } from 'electron'
import { log } from '../log'
import { isAllowedExternalUrl, isAppUrl, type AppLocation } from './urls'

/**
 * Must run before the app is ready. Sandboxes every renderer, including ones a library
 * might create, in addition to `sandbox: true` on the main window.
 */
export function enableGlobalSandbox(): void {
  app.enableSandbox()
}

function hardenWebContents(contents: WebContents, location: AppLocation): void {
  // The window only ever shows the app itself.
  contents.on('will-navigate', (event, url) => {
    if (!isAppUrl(url, location)) {
      event.preventDefault()
      log.warn('Blocked navigation to', url)
    }
  })

  // No new Electron windows. https links open in the system browser instead.
  contents.setWindowOpenHandler(({ url }) => {
    if (isAllowedExternalUrl(url)) {
      void shell.openExternal(url)
    } else {
      log.warn('Blocked window.open for', url)
    }
    return { action: 'deny' }
  })

  contents.on('will-attach-webview', (event) => {
    event.preventDefault()
    log.warn('Blocked <webview>')
  })
}

/**
 * Applies the rules from docs/DECISIONS.md to every web contents and denies all permission
 * requests (camera, notifications, …). Later features enable single permissions explicitly.
 */
export function applySecurityPolicy(location: AppLocation): void {
  app.on('web-contents-created', (_event, contents) => hardenWebContents(contents, location))

  session.defaultSession.setPermissionRequestHandler((_contents, permission, callback) => {
    log.warn('Denied permission request:', permission)
    callback(false)
  })
  session.defaultSession.setPermissionCheckHandler(() => false)
}
