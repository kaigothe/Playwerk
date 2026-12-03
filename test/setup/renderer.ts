import '@testing-library/jest-dom/vitest'
import { afterEach } from 'vitest'
import { cleanup } from '@testing-library/react'
import type { IpcClient } from '@shared/ipc/contract'
import '@renderer/i18n'

/**
 * Stand-in for the preload API; renderer unit tests never talk to a real main process.
 * Tests can replace single functions with vi.spyOn(window.playwerk.app, 'getInfo').
 */
const playwerk: IpcClient = {
  app: {
    getInfo: () =>
      Promise.resolve({
        ok: true,
        value: {
          version: '0.0.0-test',
          platform: 'darwin',
          promptToInstall: false,
          versions: { electron: '0.0.0-test', chrome: '0.0.0-test', node: '0.0.0-test' },
        },
      }),
  },
  environment: {
    detect: () =>
      Promise.resolve({
        ok: true,
        value: {
          minAnsibleCore: '2.17',
          ready: false,
          tools: [
            { name: 'ansible', state: 'ok', path: '/opt/homebrew/bin/ansible', version: '2.18.1' },
            { name: 'ansible-playbook', state: 'missing' },
            { name: 'ansible-lint', state: 'missing' },
          ],
        },
      }),
    planInstall: () =>
      Promise.resolve({
        ok: true,
        value: { method: 'manual', reason: 'unsupported-platform' },
      }),
    install: () => () => undefined,
  },
  shell: {
    openExternal: () => Promise.resolve({ ok: true, value: undefined }),
  },
  diagnostics: {
    ticker: () => () => undefined,
  },
}

Object.defineProperty(window, 'playwerk', { value: playwerk, writable: false })

afterEach(() => {
  cleanup()
})
