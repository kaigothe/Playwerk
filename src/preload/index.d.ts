import type { IpcClient, PlatformApi } from '../shared/ipc/contract'

declare global {
  interface Window {
    playwerk: IpcClient & PlatformApi
  }
}

export {}
