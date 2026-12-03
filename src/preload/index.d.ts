import type { IpcClient } from '../shared/ipc/contract'

declare global {
  interface Window {
    playwerk: IpcClient
  }
}

export {}
