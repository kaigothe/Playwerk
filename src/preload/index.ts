import { contextBridge } from 'electron'
import type { PlaywerkApi } from '@shared/app-info'

const api: PlaywerkApi = {
  appInfo: {
    platform: process.platform,
    versions: {
      electron: process.versions.electron ?? '',
      chrome: process.versions.chrome ?? '',
      node: process.versions.node,
    },
  },
}

contextBridge.exposeInMainWorld('playwerk', api)
