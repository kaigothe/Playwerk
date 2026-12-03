/** Facts about the running app, returned by `window.playwerk.app.getInfo()`. */
export interface AppInfo {
  version: string
  platform: 'darwin' | 'linux' | 'win32' | (string & {})
  versions: {
    electron: string
    chrome: string
    node: string
  }
}
