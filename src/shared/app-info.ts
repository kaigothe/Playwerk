/** Basic facts about the running app, exposed to the renderer by the preload script. */
export interface AppInfo {
  platform: 'darwin' | 'linux' | 'win32' | (string & {})
  versions: {
    electron: string
    chrome: string
    node: string
  }
}

/** The API the preload script exposes as `window.playwerk`. Grows with M1-03. */
export interface PlaywerkApi {
  appInfo: AppInfo
}
