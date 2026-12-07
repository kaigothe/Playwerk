import { isAbsolute, basename } from 'node:path'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  MAX_RECENT_PROJECTS,
  type DriftConfig,
  type ProjectEnvironment,
  type ProjectInfo,
  type RecentProject,
} from '@shared/project'
import { writeTextFile } from '../workspace/files'
import { CONFIG_FILE, withDrift, withEnvironments, withMonitoredHosts } from './config'
import type { SettingsStore } from '../settings/store'
import { detectProject, isDirectory } from './detect'

/** Thrown for a path the user gave that cannot be a project. */
export class ProjectPathError extends Error {
  constructor(
    readonly reason: 'not-absolute' | 'not-a-folder',
    readonly path: string,
  ) {
    super(`${reason}: ${path}`)
    this.name = 'ProjectPathError'
  }
}

/**
 * The project that is open, the list of recent ones, and which one to open at the next start.
 * The main process is the one source of truth; the window asks it on every load, so a reload
 * or a restart shows the same project.
 */
export class ProjectService {
  private open: ProjectInfo | undefined
  private restored = false

  constructor(private readonly settings: SettingsStore) {}

  /** The open project. On the first call after the app started, the last one is restored. */
  async current(): Promise<ProjectInfo | null> {
    if (!this.restored) {
      this.restored = true
      const last = this.settings.get().lastProject
      if (last && (await isDirectory(last))) this.open = await detectProject(last)
    }
    return this.open ?? null
  }

  /** Opens a folder as the project. */
  async openPath(path: string): Promise<ProjectInfo> {
    if (!isAbsolute(path)) throw new ProjectPathError('not-absolute', path)
    if (!(await isDirectory(path))) throw new ProjectPathError('not-a-folder', path)

    this.restored = true
    this.open = await detectProject(path)
    const recent = [path, ...this.settings.get().recentProjects.filter((p) => p !== path)]
    await this.settings.update({
      lastProject: path,
      recentProjects: recent.slice(0, MAX_RECENT_PROJECTS),
    })
    return this.open
  }

  /**
   * Writes the environments into `.playwerk/project.json` (everything else in the file stays) and
   * returns the project as it is now.
   */
  async saveEnvironments(environments: ProjectEnvironment[]): Promise<ProjectInfo> {
    const project = this.open
    if (!project) throw new ProjectPathError('not-a-folder', '')
    const existing = await readFile(join(project.path, CONFIG_FILE), 'utf8').catch(
      (error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return undefined
        throw error
      },
    )
    await writeTextFile(project.path, CONFIG_FILE, withEnvironments(existing, environments))
    this.open = await detectProject(project.path)
    return this.open
  }

  /** Writes the list of servers whose load is measured; the rest of the file stays. */
  async saveMonitoredHosts(hosts: string[]): Promise<ProjectInfo> {
    const project = this.open
    if (!project) throw new ProjectPathError('not-a-folder', '')
    const existing = await readFile(join(project.path, CONFIG_FILE), 'utf8').catch(
      (error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return undefined
        throw error
      },
    )
    await writeTextFile(project.path, CONFIG_FILE, withMonitoredHosts(existing, hosts))
    this.open = await detectProject(project.path)
    return this.open
  }

  /** Writes the drift checks (what is checked, and how often); the rest of the file stays. */
  async saveDrift(drift: DriftConfig): Promise<ProjectInfo> {
    const project = this.open
    if (!project) throw new ProjectPathError('not-a-folder', '')
    const existing = await readFile(join(project.path, CONFIG_FILE), 'utf8').catch(
      (error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return undefined
        throw error
      },
    )
    await writeTextFile(project.path, CONFIG_FILE, withDrift(existing, drift))
    this.open = await detectProject(project.path)
    return this.open
  }

  /** Closes the project; the next start opens none. The recent list stays. */
  async close(): Promise<void> {
    this.restored = true
    this.open = undefined
    await this.settings.update({ lastProject: undefined })
  }

  async recent(): Promise<RecentProject[]> {
    return Promise.all(
      this.settings.get().recentProjects.map(async (path) => ({
        path,
        name: basename(path) || path,
        exists: await isDirectory(path),
      })),
    )
  }
}
