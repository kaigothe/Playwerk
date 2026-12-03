/*
 * URL rules for the renderer. The window may only ever show the app itself; everything
 * else is either opened in the system browser (https) or blocked.
 */

export interface AppLocation {
  /** URL of the Vite dev server in development, otherwise undefined. */
  devServerUrl?: string | undefined
  /** file:// URL of the built renderer's index.html. */
  rendererFileUrl: string
}

/** True if `url` is the app's own page (dev server origin, or exactly the built index.html). */
export function isAppUrl(url: string, location: AppLocation): boolean {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return false
  }

  if (location.devServerUrl) {
    return parsed.origin === new URL(location.devServerUrl).origin
  }

  const appFile = new URL(location.rendererFileUrl)
  return parsed.protocol === 'file:' && parsed.pathname === appFile.pathname
}

/** True if `url` may be handed to the system browser: https only, no credentials in the URL. */
export function isAllowedExternalUrl(url: string): boolean {
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'https:' && !parsed.username && !parsed.password
  } catch {
    return false
  }
}
