import { setTimeout as sleep } from 'node:timers/promises'
import { app, shell } from 'electron'
import type { IpcImplementation } from '@shared/ipc/contract'
import { isAllowedExternalUrl } from '../security/urls'
import { IpcFailure } from './failure'

/** Main-process side of the IPC contract. Each area grows with its feature. */
export const ipcImplementation: IpcImplementation = {
  app: {
    getInfo: () => ({
      version: app.getVersion(),
      platform: process.platform,
      versions: {
        electron: process.versions.electron ?? '',
        chrome: process.versions.chrome ?? '',
        node: process.versions.node,
      },
    }),
  },

  shell: {
    openExternal: async ({ url }) => {
      // The schema already allows only https; checked again because this opens another program.
      if (!isAllowedExternalUrl(url))
        throw new IpcFailure('forbidden', 'Only https links can be opened.')
      await shell.openExternal(url)
    },
  },

  diagnostics: {
    ticker: async ({ count, intervalMs }, sink, signal) => {
      for (let tick = 1; tick <= count; tick++) {
        if (signal.aborted) return
        sink.next({ tick })
        if (tick < count) await sleep(intervalMs, undefined, { signal }).catch(() => undefined)
      }
    },
  },
}
