import '@testing-library/jest-dom/vitest'
import { afterEach } from 'vitest'
import { cleanup } from '@testing-library/react'
import type { PlaywerkApi } from '@shared/app-info'
import '@renderer/i18n'

/** Stand-in for the preload API; renderer unit tests never talk to a real main process. */
const playwerk: PlaywerkApi = {
  appInfo: {
    platform: 'darwin',
    versions: { electron: '0.0.0-test', chrome: '0.0.0-test', node: '0.0.0-test' },
  },
}

Object.defineProperty(window, 'playwerk', { value: playwerk, writable: false })

afterEach(() => {
  cleanup()
})
