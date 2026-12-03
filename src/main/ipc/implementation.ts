import { setTimeout as sleep } from 'node:timers/promises'
import { isAbsolute } from 'node:path'
import { app, BrowserWindow, dialog, shell } from 'electron'
import type { IpcImplementation } from '@shared/ipc/contract'
import type { UserSettings } from '@shared/project'
import { isInstallPromptSuppressed } from '../bridge/resources'
import { detectToolEnvironment, installEnvironment, planInstallation } from '../bridge/service'
import { isDirectory } from '../project/detect'
import { ProjectPathError } from '../project/service'
import { getProjects, getSettings } from '../settings/service'
import { isAllowedExternalUrl } from '../security/urls'
import { IpcFailure } from './failure'

function toUserSettings(stored: {
  theme: UserSettings['theme']
  language: UserSettings['language']
  ansibleBinDir?: string | undefined
}): UserSettings {
  return {
    theme: stored.theme,
    language: stored.language,
    ...(stored.ansibleBinDir && { ansibleBinDir: stored.ansibleBinDir }),
  }
}

/** Opens a folder as the project; a path that is no folder becomes an IPC error. */
async function openProject(path: string) {
  try {
    return await (await getProjects()).openPath(path)
  } catch (error) {
    if (error instanceof ProjectPathError) {
      throw new IpcFailure(
        error.reason === 'not-absolute' ? 'invalid-input' : 'not-found',
        error.reason === 'not-absolute'
          ? 'The path must be absolute.'
          : 'The folder does not exist.',
      )
    }
    throw error
  }
}

/** Main-process side of the IPC contract. Each area grows with its feature. */
export const ipcImplementation: IpcImplementation = {
  app: {
    getInfo: () => ({
      version: app.getVersion(),
      platform: process.platform,
      promptToInstall: !isInstallPromptSuppressed(),
      versions: {
        electron: process.versions.electron ?? '',
        chrome: process.versions.chrome ?? '',
        node: process.versions.node,
      },
    }),
  },

  environment: {
    detect: () => detectToolEnvironment(),
    planInstall: (input) => planInstallation(input?.repair ?? false),
    install: ({ method }, sink, signal) => installEnvironment(method, sink.next, signal),
  },

  project: {
    current: async () => (await getProjects()).current(),
    open: async () => {
      const window = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
      const options = { properties: ['openDirectory' as const] }
      const result = window
        ? await dialog.showOpenDialog(window, options)
        : await dialog.showOpenDialog(options)
      const folder = result.filePaths[0]
      if (result.canceled || !folder) return null
      return openProject(folder)
    },
    openPath: ({ path }) => openProject(path),
    close: async () => (await getProjects()).close(),
    recent: async () => (await getProjects()).recent(),
  },

  settings: {
    get: async () => toUserSettings((await getSettings()).get()),
    update: async ({ theme, language, ansibleBinDir }) => {
      const settings = await getSettings()
      if (ansibleBinDir) {
        if (!isAbsolute(ansibleBinDir))
          throw new IpcFailure('invalid-input', 'The folder must be an absolute path.')
        if (!(await isDirectory(ansibleBinDir)))
          throw new IpcFailure('not-found', 'The folder does not exist.')
      }
      return toUserSettings(
        await settings.update({
          ...(theme !== undefined && { theme }),
          ...(language !== undefined && { language }),
          // null removes the setting, undefined leaves it alone.
          ...(ansibleBinDir !== undefined && { ansibleBinDir: ansibleBinDir ?? undefined }),
        }),
      )
    },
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
