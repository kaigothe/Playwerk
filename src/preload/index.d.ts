import type { PlaywerkApi } from '../shared/app-info'

declare global {
  interface Window {
    playwerk: PlaywerkApi
  }
}

export {}
