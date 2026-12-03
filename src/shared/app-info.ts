/** Facts about the running app, returned by `window.playwerk.app.getInfo()`. */
export interface AppInfo {
  version: string
  platform: 'darwin' | 'linux' | 'win32' | (string & {})
  /** False only in automated tests, so that the install dialog does not open on its own. */
  promptToInstall: boolean
  versions: {
    electron: string
    chrome: string
    node: string
  }
}
