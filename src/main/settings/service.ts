import { join } from 'node:path'
import { app } from 'electron'
import { ProjectService } from '../project/service'
import { SettingsStore } from './store'

/**
 * The app's settings file and the project service, created on first use (after the userData
 * folder is final, see index.ts).
 */
let store: Promise<SettingsStore> | undefined
let project: Promise<ProjectService> | undefined

export function getSettings(): Promise<SettingsStore> {
  store ??= (async () => {
    const created = new SettingsStore(join(app.getPath('userData'), 'settings.json'))
    await created.load()
    return created
  })()
  return store
}

export function getProjects(): Promise<ProjectService> {
  project ??= getSettings().then((settings) => new ProjectService(settings))
  return project
}
