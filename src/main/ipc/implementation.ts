import { parse as parseYaml } from 'yaml'
import { setTimeout as sleep } from 'node:timers/promises'
import { readFileSync } from 'node:fs'
import { stat } from 'node:fs/promises'
import { basename, isAbsolute, join } from 'node:path'
import { applyNativeTheme } from '../native-theme'
import { app, BrowserWindow, dialog, Notification, shell } from 'electron'
import type { IpcImplementation } from '@shared/ipc/contract'
import type { UserSettings } from '@shared/project'
import { isInstallPromptSuppressed } from '../bridge/resources'
import { detectToolEnvironment, installEnvironment, planInstallation } from '../bridge/service'
import {
  callbackPluginsDir,
  cliEntry,
  cliLauncherPath,
  exampleParentDir,
  exampleProjectDir,
  keychain,
  languageServerEntry,
  vaultClientProgram,
} from '../bridge/resources'
import { pullRemote, pushBranch } from '../git/sync'
import { GitCommandError, GitWriteInputError } from '../git/writer'
import { GitInputError } from '../git/reader'
import { getController, getToolEnv, locateTool } from '../bridge/service'
import { isDirectory } from '../project/detect'
import { ConfigWriteError } from '../project/config'
import { ProjectPathError } from '../project/service'
import { createProject, CreateProjectError } from '../project/create'
import { getProjects, getSettings } from '../settings/service'
import type { StoredSettings } from '../settings/store'
import { isAllowedExternalUrl } from '../security/urls'
import { ModuleDocs } from '../lsp/docs'
import { ModuleCatalog } from '../modules/catalog'
import { TemplateInputError, TemplateService } from '../template/service'
import { LspService } from '../lsp/service'
import { createLanguageServerHost } from '../lsp/setup'
import { mkdir, writeFile, chmod } from 'node:fs/promises'
import { dirname } from 'node:path'
import { projectVariables } from '../lsp/variables'
import { appliesTo } from '@shared/project-model/applies'
import { encryptedFilesFor, resolveHost } from '@shared/project-model/precedence'
import { lookup, summarize } from '@shared/project-model/query'
import { ModelService } from '../model/service'
import { CleanupService } from '../cleanup/service'
import { exportDocs } from '../docs-export/export'
import { checkRequest, generateRole } from '@shared/role-assistant'
import { copyExampleProject } from '../learn/example'
import { dockerAvailable } from '../role-assistant/docker'
import { buildVariableDocs } from '../docs/variable-docs'
import { HookService, launcherScript } from '../secrets/hook'
import { SecretsInputError, SecretsService } from '../secrets/service'
import { RunInputError, RunService } from '../run/service'
import { CheckInputError, CheckService } from '../check/service'
import { testConnection } from '../inventory/connection-test'
import { LiveInputError, LiveService } from '../live/service'
import { MonitorService } from '../monitor/service'
import { SYSTEM_SAMPLE_COMMAND, parseSystemSample } from '@shared/system-info'
import { TerminalService } from '../ssh/terminal-service'
import { RecordingService } from '../ssh/recording'
import { getDatabase, projectKey } from '../db/service'
import { HistoryService } from '../history/service'
import { DriftService } from '../drift/service'
import { Notifier } from '../notify/notifier'
import { AiService } from '../ai/service'
import { forkAiWorker } from '../ai/fork'
import { ModelManager } from '../ai/manager'
import { AiSearch } from '../modules/ai-search'
import { SemanticIndex } from '../modules/semantic'
import { BEKKO_A8M } from '../ai/model'
import { ModelStore } from '../ai/store'
import { SnippetError, SnippetService } from '../snippets/service'
import type { RunEvent } from '@shared/run'
import { readGitCommit } from '../git/commit'
import { LibraryInputError, LibraryService } from '../library/service'
import { InventoryEditor } from '../inventory/editor'
import { InventoryInputError, InventoryService } from '../inventory/service'
import { SecretStore } from '../vault/secret-store'
import { VaultInputError, VaultService, VaultToolError } from '../vault/service'
import { WorkspaceError } from '../workspace/actions'
import { ConflictError, NotAFileError } from '../workspace/files'
import { normaliseRelative, resolveInside, UnsafePathError } from '../workspace/safe-path'
import { NoProjectError, WorkspaceService } from '../workspace/service'
import { log } from '../log'
import { IpcFailure } from './failure'

function toUserSettings(stored: {
  theme: UserSettings['theme']
  language: UserSettings['language']
  ansibleBinDir?: string | undefined
  trimTrailingWhitespace: boolean
  renderDocBlocks: boolean
  autoSave: UserSettings['autoSave']
  autoSaveDelayMs: number
  runInTray: boolean
  autostart: boolean
  monitorAlerts: boolean
  monitorLimits: UserSettings['monitorLimits']
  recordingRetentionDays: number
  runHistoryDays: number
  aiSearch: boolean
  gitAutoFetch: boolean
  learnMode: boolean
  explorerWidth: number
}): UserSettings {
  return {
    theme: stored.theme,
    language: stored.language,
    trimTrailingWhitespace: stored.trimTrailingWhitespace,
    renderDocBlocks: stored.renderDocBlocks,
    autoSave: stored.autoSave,
    autoSaveDelayMs: stored.autoSaveDelayMs,
    runInTray: stored.runInTray,
    autostart: stored.autostart,
    monitorAlerts: stored.monitorAlerts,
    monitorLimits: stored.monitorLimits,
    recordingRetentionDays: stored.recordingRetentionDays,
    runHistoryDays: stored.runHistoryDays,
    aiSearch: stored.aiSearch,
    gitAutoFetch: stored.gitAutoFetch,
    learnMode: stored.learnMode,
    explorerWidth: stored.explorerWidth,
    ...(stored.ansibleBinDir && { ansibleBinDir: stored.ansibleBinDir }),
  }
}

const workspace = new WorkspaceService({
  getRoot: async () => (await (await getProjects()).current())?.path,
  getController,
  getEnv: getToolEnv,
  trash: (absolute) => shell.trashItem(absolute),
  show: (absolute) => shell.showItemInFolder(absolute),
})

export const vaultService = new VaultService({
  getRoot: async () => (await (await getProjects()).current())?.path,
  projectVaultIds: async () => {
    const config = (await (await getProjects()).current())?.config
    return config?.status === 'ok' ? config.config.vaultIds : []
  },
  store: new SecretStore(() => join(app.getPath('userData'), 'vault-secrets.json'), keychain()),
  controller: getController,
  locateTool,
  toolEnv: getToolEnv,
  clientProgram: vaultClientProgram(),
})

const inventoryService = new InventoryService({
  getRoot: async () => (await (await getProjects()).current())?.path,
  configuredInventory: async () => {
    const config = (await (await getProjects()).current())?.config
    return config?.status === 'ok' ? config.config.inventory : undefined
  },
  usualInventories: async () => (await (await getProjects()).current())?.facts.inventories ?? [],
  controller: getController,
  locateTool,
  toolEnv: getToolEnv,
  vaultSession: () => vaultService.session(),
})

const liveService = new LiveService({
  getRoot: async () => (await (await getProjects()).current())?.path,
  inventory: inventoryService,
  controller: getController,
  locateTool,
  toolEnv: getToolEnv,
  vaultSession: () => vaultService.session(),
  cacheDir: () => join(app.getPath('userData'), 'live-cache'),
  knownNames: async () => {
    const model = await modelService.model()
    return {
      names: new Set(model.definitions.map((definition) => definition.name)),
      encryptedFiles: model.encryptedFiles.length,
    }
  },
  vaultFileVars: async (host, source) => {
    const inventory = await inventoryService.load(source)
    if (inventory.status !== 'ok') return undefined
    const files = encryptedFilesFor(await modelService.model(), inventory.model, host)
    const merged: Record<string, unknown> = {}
    for (const file of files) {
      const read = await vaultService.readFile(file)
      if (read.status !== 'ok') continue
      const parsed: unknown = parseYaml(read.content)
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed))
        Object.assign(merged, parsed)
    }
    return merged
  },
})

export const monitorService = new MonitorService({
  db: () => getDatabase(),
  project: async () => {
    const info = (await (await getProjects()).current()) ?? undefined
    if (!info) return undefined
    const config = info.config?.status === 'ok' ? info.config.config : undefined
    return {
      key: projectKey(info.path),
      hosts: config?.monitoredHosts ?? [],
      ...(config?.inventory && { source: config.inventory }),
    }
  },
  sample: async (host, source) => {
    const run = await terminalService.exec(host, source, SYSTEM_SAMPLE_COMMAND)
    return run.status === 'ok' ? parseSystemSample(run.stdout) : undefined
  },
  alertsEnabled: async () => (await getSettings()).get().monitorAlerts,
  alertLimits: async () => (await getSettings()).get().monitorLimits,
  alert: ({ host, metric, percent, limit }) => {
    void (async () => {
      const german = (await getSettings()).get().language === 'de'
      const texts = {
        disk: german
          ? [`Festplatte fast voll: ${host}`, `${percent} % belegt (Grenze ${limit} %).`]
          : [`Disk almost full: ${host}`, `${percent}% used (limit ${limit}%).`],
        mem: german
          ? [`Arbeitsspeicher knapp: ${host}`, `${percent} % belegt (Grenze ${limit} %).`]
          : [`Memory running low: ${host}`, `${percent}% in use (limit ${limit}%).`],
        cpu: german
          ? [`Dauerhohe Last: ${host}`, `${percent} % seit 15 Minuten (Grenze ${limit} %).`]
          : [`Sustained high load: ${host}`, `${percent}% for 15 minutes (limit ${limit}%).`],
      }[metric]
      notifier.notify({
        title: texts[0]!,
        body: texts[1]!,
        target: { section: 'inventory', host },
      })
    })()
  },
})

/** Told after every settings change (the tray and autostart follow the settings). */
let settingsListener: ((stored: StoredSettings) => void) | undefined
export function onSettingsChanged(listener: (stored: StoredSettings) => void): void {
  settingsListener = listener
}

// E2E tests keep known_hosts and ssh config in their own folder, never in the real ~/.ssh.
const testSshDir = !app.isPackaged ? process.env['PLAYWERK_TEST_SSH_DIR'] : undefined

const currentProjectKey = async () => {
  const path = (await (await getProjects()).current())?.path
  return path ? projectKey(path) : undefined
}

export const historyService = new HistoryService({
  db: () => getDatabase(),
  project: currentProjectKey,
  retentionDays: async () => (await getSettings()).get().runHistoryDays,
})

/** The model of the AI search and the process that runs it (started on demand, ended when idle). */
/** Tests may point the download at a server of their own (a file with the manifest); never in a packaged app. */
const aiManifest: typeof BEKKO_A8M =
  (!app.isPackaged && process.env['PLAYWERK_TEST_AI_MANIFEST']
    ? (JSON.parse(
        readFileSync(process.env['PLAYWERK_TEST_AI_MANIFEST'], 'utf8'),
      ) as typeof BEKKO_A8M)
    : undefined) ?? BEKKO_A8M
export const aiModels = new ModelStore(
  // Asked for when used: tests set the data folder of the app after this file has been loaded.
  () =>
    // Tests keep the model in a folder of their own, never in the user's data.
    (!app.isPackaged && process.env['PLAYWERK_TEST_AI_MODEL_DIR']) ||
    join(app.getPath('userData'), 'ai-models', aiManifest.id),
  aiManifest,
)
export const aiService = new AiService({
  store: aiModels,
  spawn: () => forkAiWorker(join(__dirname, 'ai-worker.js')),
})

export const aiManager = new ModelManager({
  store: aiModels,
  stopWorker: () => aiService.stop(),
  enabled: async () => (await getSettings()).get().aiSearch,
  offered: async () => (await getSettings()).get().aiModelOffered,
  markOffered: async () => void (await (await getSettings()).update({ aiModelOffered: true })),
})

export const snippetService = new SnippetService({
  projectRoot: async () => (await (await getProjects()).current())?.path,
  personalDir: () => join(app.getPath('userData'), 'snippets'),
})

export const driftService = new DriftService({
  project: async () => {
    const project = await (await getProjects()).current()
    if (!project) return undefined
    return {
      path: project.path,
      config: project.config.status === 'ok' ? project.config.config.drift : undefined,
    }
  },
  run: async (options) => {
    const events: RunEvent[] = []
    try {
      await runService.start(options, (event) => events.push(event), undefined, 'drift')
    } catch {
      return 'failed'
    }
    const error = events.find((event) => event.type === 'error')
    if (error?.type === 'error')
      return error.reason === 'busy'
        ? 'busy'
        : error.reason === 'ansible-not-found'
          ? 'no-ansible'
          : 'failed'
    return events
  },
  // A check never asks for a password: with a vault that is not open it is skipped.
  vaultLocked: async () => (await vaultService.status()).ids.some((id) => !id.unlocked),
  history: historyService,
  notify: ({ title, body }) =>
    notifier.notify({ title, body, target: { section: 'run', tab: 'drift' } }),
})

/** Everything the app tells the user from the background goes through here: shown, and kept for the tray menu. */
export const notifier = new Notifier({
  show: (notification, activate) => {
    if (!Notification.isSupported()) return
    const note = new Notification({ title: notification.title, body: notification.body })
    note.on('click', activate)
    note.show()
  },
  focused: () => BrowserWindow.getFocusedWindow() !== null,
})

export const recordingService = new RecordingService({
  db: () => getDatabase(),
  dir: () => join(app.getPath('userData'), 'recordings'),
  project: async () => {
    const path = (await (await getProjects()).current())?.path
    return path ? projectKey(path) : undefined
  },
  retentionDays: async () => (await getSettings()).get().recordingRetentionDays,
})

/** Passphrases of SSH key files the user asked to remember: the keychain, never a plain file. */
const sshKeyStore = new SecretStore(
  () => join(app.getPath('userData'), 'ssh-key-secrets.json'),
  keychain(),
)
const SSH_KEYS = 'ssh-key-passphrases'

export const terminalService = new TerminalService({
  recordings: recordingService,
  connectionVars: (host, source) => liveService.connectionVars(host, source),
  ssh: {
    // The agent of the user's login shell (a Finder start does not inherit it everywhere).
    agentSocket: async () => (await getToolEnv())['SSH_AUTH_SOCK'] ?? process.env['SSH_AUTH_SOCK'],
    passphrases: {
      get: (file) => sshKeyStore.get(SSH_KEYS, file),
      set: async (file, passphrase) =>
        void (await sshKeyStore.set(SSH_KEYS, file, passphrase, true)),
      remove: (file) => sshKeyStore.remove(SSH_KEYS, file),
      available: () => sshKeyStore.storage === 'keychain',
    },
    ...(testSshDir && {
      knownHostsFile: join(testSshDir, 'known_hosts'),
      readSshConfig: async () => '',
      agentSocket: undefined,
    }),
  },
})

/**
 * The names a file that is encrypted as a whole defines, while the vault is open (`undefined` when
 * it is not). Read again only when the file changed; the values are dropped at once.
 */
const vaultNameCache = new Map<string, { mtimeMs: number; size: number; names: string[] }>()
async function vaultNamesOf(path: string): Promise<string[] | undefined> {
  if (!(await vaultService.status()).ids.some((id) => id.unlocked)) return undefined
  const root = (await (await getProjects()).current())?.path
  const info = root ? await stat(join(root, path)).catch(() => undefined) : undefined
  const cached = vaultNameCache.get(path)
  if (info && cached && cached.mtimeMs === info.mtimeMs && cached.size === info.size) {
    return cached.names
  }
  const read = await vaultService.readFile(path)
  if (read.status !== 'ok') return undefined
  const parsed: unknown = parseYaml(read.content)
  const names =
    parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? Object.keys(parsed) : []
  vaultNameCache.set(path, { mtimeMs: read.mtimeMs, size: read.size, names })
  return names
}

const libraryService = new LibraryService({
  getRoot: async () => (await (await getProjects()).current())?.path,
  model: () => modelService.model(),
  docs: (root) => buildVariableDocs(root),
})

const templateService = new TemplateService({
  getRoot: async () => (await (await getProjects()).current())?.path,
  inventory: inventoryService,
  live: liveService,
  controller: getController,
  locateTool,
  toolEnv: getToolEnv,
  vaultSession: () => vaultService.session(),
})

const checkService = new CheckService({
  getRoot: async () => (await (await getProjects()).current())?.path,
  inventory: async () => (await inventoryService.sources().catch(() => undefined))?.preferred,
  controller: getController,
  locateTool,
  toolEnv: getToolEnv,
  vaultSession: () => vaultService.session(),
})

const secretsService = new SecretsService({
  getRoot: async () => (await (await getProjects()).current())?.path,
  vault: vaultService,
})

const modelService = new ModelService({
  getRoot: async () => (await (await getProjects()).current())?.path,
  inventorySources: async () =>
    (await inventoryService.sources().catch(() => undefined))?.sources ?? [],
})

const cleanupService = new CleanupService({
  getRoot: async () => (await (await getProjects()).current())?.path,
  // With the vault open, the names inside encrypted files count as definitions.
  model: () => modelService.modelWithVaultNames(vaultNamesOf),
})

const hookService = new HookService({
  getRoot: async () => (await (await getProjects()).current())?.path,
  ensureLauncher: async () => {
    const path = cliLauncherPath()
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, launcherScript(process.execPath, cliEntry()))
    await chmod(path, 0o755)
    return path
  },
})

const runService = new RunService({
  getRoot: async () => (await (await getProjects()).current())?.path,
  defaultInventory: async () =>
    (await inventoryService.sources().catch(() => undefined))?.preferred,
  controller: getController,
  locateTool,
  toolEnv: getToolEnv,
  vault: vaultService,
  callbackPluginsDir: callbackPluginsDir(),
  history: (options, startedAt, git, kind) => historyService.begin(options, startedAt, git, kind),
  gitCommit: async (root) => readGitCommit(await getController(), root),
  recorded: () =>
    void historyService
      .prune()
      .catch((error: unknown) => log.warn('Pruning the run history failed', error)),
  // Only when nobody is looking at the window.
  notify: ({ title, body }) =>
    notifier.notify({
      title,
      body,
      target: { section: 'run', tab: 'history' },
      onlyUnfocused: true,
    }),
})

const inventoryEditor = new InventoryEditor({
  getRoot: async () => (await (await getProjects()).current())?.path,
  inventory: inventoryService,
})

/** The search by meaning of the module explorer: the vectors of the modules and what is needed to use them. */
export const aiSearchService = new AiSearch({
  embed: (texts) => aiService.embed(texts),
  warmUp: () => aiService.warmUp(),
  worker: () => aiService.status(),
  onWorker: (listener) => aiService.onStatus(listener),
  model: () => aiManager.status(),
  onModel: (listener) => aiManager.onStatus(listener),
  index: new SemanticIndex({
    embed: (texts) => aiService.embed(texts),
    // Asked for when used: tests set the data folder of the app after this file has been loaded.
    cacheFile: () => join(app.getPath('userData'), 'module-embeddings'),
    model: `${BEKKO_A8M.id}@${BEKKO_A8M.baseUrl.split('/').pop()}`,
    dimension: BEKKO_A8M.dimension,
  }),
})

export const moduleCatalog = new ModuleCatalog({
  controller: getController,
  findTool: locateTool,
  env: getToolEnv,
  cwd: async () => (await (await getProjects()).current())?.path,
  cacheFile: () => join(app.getPath('userData'), 'module-index.json'),
  semantic: {
    onIndex: (items) => aiSearchService.onIndex(items),
    rank: (query, accepts) => aiSearchService.rank(query, accepts),
  },
})

export const lspService = new LspService({
  getRoot: async () => (await (await getProjects()).current())?.path,
  docs: new ModuleDocs({
    controller: getController,
    findAnsibleDoc: () => locateTool('ansible-doc'),
  }),
  projectVariables: async () =>
    projectVariables(await modelService.modelWithVaultNames(vaultNamesOf)),
  fileExists: async (path) => {
    try {
      const root = (await (await getProjects()).current())?.path
      return root !== undefined && (await stat(await resolveInside(root, path))).isFile()
    } catch {
      return false
    }
  },
  createHost: () =>
    createLanguageServerHost({
      entry: languageServerEntry(),
      env: getToolEnv,
      locateTool,
      controller: getController,
    }),
})

/** Runs a file operation; what the user can fix becomes a specific error code. */
async function filesCall<T>(call: () => Promise<T>): Promise<T> {
  try {
    return await call()
  } catch (error) {
    if (error instanceof NoProjectError) throw new IpcFailure('not-found', 'No project is open.')
    if (error instanceof UnsafePathError)
      throw new IpcFailure('forbidden', `Path not allowed (${error.reason}).`)
    if (error instanceof SecretsInputError) throw new IpcFailure('invalid-input', error.message)
    if (error instanceof SnippetError)
      throw new IpcFailure(
        error.reason === 'not-found' || error.reason === 'no-project'
          ? 'not-found'
          : 'invalid-input',
        error.message,
      )
    if (error instanceof ConfigWriteError) throw new IpcFailure('invalid-input', error.message)
    if (error instanceof GitWriteInputError) throw new IpcFailure('invalid-input', error.message)
    if (error instanceof GitCommandError)
      throw new IpcFailure('internal', `${error.code}: ${error.message}`)
    if (error instanceof GitInputError) throw new IpcFailure('invalid-input', error.message)
    if (error instanceof RunInputError) throw new IpcFailure('invalid-input', error.message)
    if (error instanceof CheckInputError) throw new IpcFailure('invalid-input', error.message)
    if (error instanceof TemplateInputError) throw new IpcFailure('invalid-input', error.message)
    if (error instanceof InventoryInputError) throw new IpcFailure('invalid-input', error.message)
    if (error instanceof LiveInputError) throw new IpcFailure('invalid-input', error.message)
    if (error instanceof LibraryInputError) throw new IpcFailure('invalid-input', error.message)
    if (error instanceof VaultInputError) throw new IpcFailure('invalid-input', error.message)
    if (error instanceof VaultToolError) {
      throw new IpcFailure(
        error.reason === 'tool-missing' ? 'unavailable' : 'internal',
        error.message,
      )
    }
    if (error instanceof ConflictError) throw new IpcFailure('conflict', 'The file was changed.')
    if (error instanceof NotAFileError) throw new IpcFailure('invalid-input', 'That is a folder.')
    if (error instanceof WorkspaceError) {
      const code =
        error.reason === 'exists'
          ? 'exists'
          : error.reason === 'invalid'
            ? 'invalid-input'
            : 'not-found'
      throw new IpcFailure(code, error.message)
    }
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'ENOENT' || code === 'ENOTDIR') throw new IpcFailure('not-found', 'Not found.')
    if (code === 'EACCES' || code === 'EPERM') throw new IpcFailure('forbidden', 'Not permitted.')
    throw error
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

/** Creates a project folder with `ansible.cfg` and a first role, and opens it. */
async function createAndOpenProject(input: { parent: string; name: string; role: string }) {
  try {
    const root = await createProject(
      { controller: getController, locateTool, toolEnv: getToolEnv },
      input,
    )
    return await openProject(root)
  } catch (error) {
    if (error instanceof CreateProjectError) {
      switch (error.reason) {
        case 'exists':
          throw new IpcFailure('exists', 'A folder with this name exists already.')
        case 'bad-parent':
          throw new IpcFailure('not-found', 'The parent folder does not exist.')
        case 'invalid-name':
        case 'invalid-role':
          throw new IpcFailure('invalid-input', 'The name is not valid.')
        default:
          // ansible-galaxy missing or failed; its output stays in the log, not in the message.
          log.warn('Creating a project failed', error.message)
          throw new IpcFailure('unavailable', 'ansible-galaxy could not create the role.')
      }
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
    navigation: async (_input, sink, signal) => {
      const stop = notifier.onNavigate((target) => sink.next(target))
      await new Promise<void>((resolve) =>
        signal.addEventListener('abort', () => resolve(), { once: true }),
      )
      stop()
    },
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
    chooseParent: async () => {
      const window = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
      const options = { properties: ['openDirectory' as const, 'createDirectory' as const] }
      const result = window
        ? await dialog.showOpenDialog(window, options)
        : await dialog.showOpenDialog(options)
      const folder = result.filePaths[0]
      return result.canceled || !folder ? null : folder
    },
    create: (input) => createAndOpenProject(input),
    close: async () => (await getProjects()).close(),
    recent: async () => (await getProjects()).recent(),
    saveMonitoredHosts: ({ hosts }) =>
      filesCall(async () => (await getProjects()).saveMonitoredHosts(hosts)),
    saveDrift: (drift) => filesCall(async () => (await getProjects()).saveDrift(drift)),
    saveEnvironments: ({ environments }) =>
      filesCall(async () => (await getProjects()).saveEnvironments(environments)),
  },

  workspace: {
    list: ({ dir }) => filesCall(() => workspace.list(dir)),
    paths: () => filesCall(() => workspace.paths()),
    create: ({ path, kind }) => filesCall(() => workspace.create(path, kind)),
    rename: ({ from, to }) => filesCall(() => workspace.rename(from, to)),
    copy: ({ from, to }) => filesCall(() => workspace.copy(from, to)),
    createRole: ({ dir, name }) => filesCall(() => workspace.createRole(dir, name)),
    trash: ({ path }) => filesCall(() => workspace.trash(path)),
    reveal: ({ path }) => filesCall(() => workspace.reveal(path)),
    readFile: ({ path }) => filesCall(() => workspace.readFile(path)),
    writeFile: ({ path, content, expectedMtimeMs, bom }) =>
      filesCall(() => workspace.writeFile(path, content, { expectedMtimeMs, bom })),
    stat: ({ paths }) => filesCall(() => workspace.stat(paths)),
    watch: (_input, sink, signal) => workspace.watch(sink.next, signal),
  },

  terminal: {
    open: ({ host, source, cols, rows, record }, sink, signal) =>
      terminalService.open(host, source, { cols, rows }, sink.next, signal, record === true),
    record: ({ id, on }) => terminalService.setRecording(id, on),
    write: ({ id, data }) => terminalService.write(id, data),
    resize: ({ id, cols, rows }) => terminalService.resize(id, cols, rows),
    answer: ({ promptId, accept, text, remember }) =>
      terminalService.answer(promptId, {
        ...(accept !== undefined && { accept }),
        ...(text !== undefined && { text }),
        ...(remember !== undefined && { remember }),
      }),
    connection: ({ host, source }) => filesCall(() => terminalService.connection(host, source)),
    connected: () => terminalService.connected(),
    connections: async (_input, sink, signal) => {
      sink.next(await terminalService.connected())
      const stop = terminalService.onConnectionsChange((hosts) => sink.next(hosts))
      await new Promise<void>((resolve) =>
        signal.addEventListener('abort', () => resolve(), { once: true }),
      )
      stop()
    },
    disconnect: ({ host }) => terminalService.disconnect(host),
  },

  system: {
    sample: ({ host, source }) =>
      filesCall(async () => {
        const run = await terminalService.exec(host, source, SYSTEM_SAMPLE_COMMAND)
        return run.status === 'ok' ? parseSystemSample(run.stdout) : run
      }),
  },

  monitor: {
    series: ({ host }) => filesCall(() => monitorService.series(host)),
    measureNow: () => monitorService.tick(),
  },

  ai: {
    status: async (_input, sink, signal) => {
      sink.next(aiService.status())
      const stop = aiService.onStatus((status) => sink.next(status))
      await new Promise<void>((resolve) =>
        signal.addEventListener('abort', () => resolve(), { once: true }),
      )
      stop()
    },
    model: async (_input, sink, signal) => {
      sink.next(await aiManager.refresh())
      const stop = aiManager.onStatus((status) => sink.next(status))
      await new Promise<void>((resolve) =>
        signal.addEventListener('abort', () => resolve(), { once: true }),
      )
      stop()
    },
    ensureModel: () => filesCall(() => aiManager.ensure()),
    download: () => filesCall(() => aiManager.start()),
    cancelDownload: () => filesCall(() => aiManager.cancel()),
    removeModel: () => filesCall(() => aiManager.remove()),
    revealModel: () =>
      filesCall(async () => {
        await mkdir(aiModels.dir, { recursive: true })
        await shell.openPath(aiModels.dir)
      }),
    selfTest: () => filesCall(() => aiService.selfTest()),
  },
  snippets: {
    list: () => filesCall(() => snippetService.list()),
    save: (request) => filesCall(() => snippetService.save(request)),
    remove: ({ id }) => filesCall(() => snippetService.remove(id)),
  },
  drift: {
    state: () => filesCall(() => driftService.state()),
    check: ({ index }) => filesCall(() => driftService.checkNow(index)),
  },
  history: {
    list: (filter) => filesCall(() => historyService.list(filter)),
    detail: ({ id }) => filesCall(() => historyService.detail(id)),
    remove: ({ id }) => filesCall(() => historyService.remove(id)),
  },
  recordings: {
    list: ({ host }) => filesCall(() => recordingService.list(host)),
    read: ({ id }) => filesCall(() => recordingService.read(id)),
    remove: ({ id }) => filesCall(() => recordingService.remove(id)),
    export: ({ id }) =>
      filesCall(async () => {
        const info = (await recordingService.list()).find((recording) => recording.id === id)
        if (!info) return { status: 'gone' as const }
        const chosen = await dialog.showSaveDialog({
          defaultPath: `${info.host}-${new Date(info.started).toISOString().slice(0, 10)}.cast`,
          filters: [{ name: 'asciicast', extensions: ['cast'] }],
        })
        if (chosen.canceled || !chosen.filePath) return { status: 'cancelled' as const }
        const saved = await recordingService.exportTo(id, chosen.filePath)
        return saved
          ? { status: 'saved' as const, path: chosen.filePath }
          : { status: 'gone' as const }
      }),
  },

  git: {
    status: () => filesCall(() => workspace.gitStatus()),
    fetch: (_input, sink, signal) =>
      filesCall(async () => {
        const writer = await workspace.gitWriter()
        await writer.exec(['fetch', '--prune', '--progress'], {
          signal,
          timeoutMs: 10 * 60_000,
          onProgress: (progress) => sink.next({ type: 'progress', progress }),
        })
      }),
    pull: ({ park }, sink, signal) =>
      filesCall(async () => {
        const writer = await workspace.gitWriter()
        await pullRemote(writer, {
          park,
          signal,
          onProgress: (progress) => sink.next({ type: 'progress', progress }),
        })
      }),
    push: (_input, sink, signal) =>
      filesCall(async () => {
        const writer = await workspace.gitWriter()
        await pushBranch(writer, {
          signal,
          onProgress: (progress) => sink.next({ type: 'progress', progress }),
        })
      }),
    identity: () => filesCall(() => workspace.gitWriter().then((writer) => writer.identity())),
    setIdentity: ({ name, email, scope }) =>
      filesCall(() =>
        workspace.gitWriter().then((writer) => writer.setIdentity({ name, email }, scope)),
      ),
    commit: (request) => filesCall(async () => ({ sha: await workspace.gitCommit(request) })),
    undoCommit: () => filesCall(() => workspace.gitUndoCommit()),
    head: () =>
      filesCall(async () => {
        const answer = await workspace.gitReader().then((reader) => reader.log(0, 1))
        return answer.status === 'ok'
          ? { status: 'ok' as const, commit: answer.commits[0], hasUpstream: answer.hasUpstream }
          : answer
      }),
    discard: ({ paths }) => filesCall(() => workspace.gitDiscard(paths)),
    ignore: ({ path }) => filesCall(() => workspace.gitIgnore(path)),
    changes: () => filesCall(() => workspace.gitReader().then((reader) => reader.changes())),
    diff: ({ path }) => filesCall(() => workspace.gitReader().then((reader) => reader.diff(path))),
    log: ({ skip, text, author }) =>
      filesCall(() =>
        workspace.gitReader().then((reader) =>
          reader.log(skip, undefined, {
            ...(text ? { text } : {}),
            ...(author ? { author } : {}),
          }),
        ),
      ),
    revert: ({ sha }) => filesCall(async () => ({ sha: await workspace.gitRevert(sha) })),
    commitFiles: ({ sha }) =>
      filesCall(() => workspace.gitReader().then((reader) => reader.commitFiles(sha))),
    commitDiff: ({ sha, path }) =>
      filesCall(() => workspace.gitReader().then((reader) => reader.commitDiff(sha, path))),
    vaultDiff: ({ path, reveal }) =>
      filesCall(() =>
        workspace.gitVaultDiff(path, reveal, (cipher) => vaultService.decryptValue(cipher)),
      ),
    markResolved: ({ paths }) => filesCall(() => workspace.gitMarkResolved(paths)),
    continueOperation: () => filesCall(() => workspace.gitContinue()),
    abortOperation: () => filesCall(() => workspace.gitAbort()),
    mergeBranch: ({ name }) => filesCall(() => workspace.gitMerge(name)),
    setupInfo: () => filesCall(() => workspace.gitSetupInfo()),
    setup: (request) =>
      filesCall(() =>
        workspace.gitSetup(request, {
          scan: async (paths) => {
            const result = await secretsService.scan(undefined, paths)
            return result.status === 'ok' ? result.findings : []
          },
          installHook: () => hookService.install(),
        }),
      ),
    checkRemote: ({ url }) => filesCall(() => workspace.gitCheckRemote(url)),
    connectRemote: (request) => filesCall(() => workspace.gitConnectRemote(request)),
    switchBranch: ({ name, changes }) => filesCall(() => workspace.gitSwitchBranch(name, changes)),
    createBranch: ({ name }) => filesCall(() => workspace.gitCreateBranch(name)),
    renameBranch: ({ from, to }) => filesCall(() => workspace.gitRenameBranch(from, to)),
    deleteBranch: ({ name, force }) => filesCall(() => workspace.gitDeleteBranch(name, force)),
    parked: () => filesCall(() => workspace.gitParkedBranches()),
    restoreParked: () => filesCall(() => workspace.gitRestoreParked()),
    overview: () => filesCall(() => workspace.gitReader().then((reader) => reader.overview())),
  },

  modules: {
    search: ({ query, collection, type, limit }) =>
      filesCall(() =>
        moduleCatalog.query({
          query,
          ...(collection && { collection }),
          ...(type && { type }),
          ...(limit !== undefined && { limit }),
        }),
      ),
    detail: ({ name, type }) => filesCall(() => moduleCatalog.detail(name, type)),
    rebuild: () => filesCall(() => moduleCatalog.rebuild()),
    ai: async (_input, sink, signal) => {
      sink.next(aiSearchService.state())
      const stop = aiSearchService.onChange((state) => sink.next(state))
      await new Promise<void>((resolve) =>
        signal.addEventListener('abort', () => resolve(), { once: true }),
      )
      stop()
    },
    status: async (_input, sink, signal) => {
      sink.next(moduleCatalog.status)
      const unsubscribe = moduleCatalog.subscribe((status) => sink.next(status))
      await new Promise<void>((resolve) =>
        signal.addEventListener('abort', () => resolve(), { once: true }),
      )
      unsubscribe()
    },
  },

  template: {
    render: (request) => filesCall(() => templateService.render(request)),
    diff: (request) => filesCall(() => templateService.diff(request)),
    evaluate: (request) => filesCall(() => templateService.evaluate(request)),
    context: ({ path }) => filesCall(() => templateService.context(path)),
  },

  vault: {
    status: () => filesCall(() => vaultService.status()),
    overview: () => filesCall(() => vaultService.overview()),
    unlock: ({ id, password, remember }) =>
      filesCall(() => vaultService.unlock(id, password, remember)),
    lock: ({ id }) => filesCall(() => vaultService.lock(id)),
    readFile: ({ path }) => filesCall(() => vaultService.readFile(path)),
    writeFile: ({ path, content, expectedMtimeMs }) =>
      filesCall(() => vaultService.writeFile(path, content, expectedMtimeMs)),
    decryptValue: ({ ciphertext }) => filesCall(() => vaultService.decryptValue(ciphertext)),
    encryptValue: ({ id, text, name }) =>
      filesCall(async () => ({ yaml: await vaultService.encryptValue(id, text, name) })),
  },

  run: {
    start: (options, sink, signal) => filesCall(() => runService.start(options, sink.next, signal)),
    listHosts: (options) => filesCall(() => runService.listHosts(options)),
    fingerprint: () => filesCall(() => runService.fingerprint()),
    listTags: ({ playbook, source }) => filesCall(() => runService.listTags(playbook, source)),
  },

  library: {
    list: () => filesCall(() => libraryService.list()),
    setDescription: ({ name, description, type, example }) =>
      filesCall(() => libraryService.setDescription(name, { description, type, example })),
  },

  live: {
    host: ({ host, source, play }) => filesCall(() => liveService.host(host, source, play)),
    reveal: ({ host, name }) => filesCall(() => Promise.resolve(liveService.reveal(host, name))),
    facts: ({ host, source, refresh }) => filesCall(() => liveService.facts(host, source, refresh)),
  },

  cleanup: {
    report: () => filesCall(() => cleanupService.report()),
    preview: ({ path, name, line }) =>
      filesCall(() => cleanupService.previewRemoval(path, name, line)),
    remove: ({ path, name, line }) =>
      filesCall(() => cleanupService.removeVariable(path, name, line)),
    ignore: ({ kind, name, path, reason }) =>
      filesCall(() =>
        cleanupService.ignore({
          kind,
          reason,
          ...(name !== undefined && { name }),
          ...(path !== undefined && { path }),
        }),
      ),
    unignore: ({ kind, name, path }) =>
      filesCall(() =>
        cleanupService.unignore({
          kind,
          ...(name !== undefined && { name }),
          ...(path !== undefined && { path }),
        }),
      ),
  },

  model: {
    summary: () => filesCall(async () => summarize(await modelService.model())),
    host: ({ host, source, play }) =>
      filesCall(async () => {
        const sources = await inventoryService.sources()
        const chosen = source ?? sources.preferred ?? sources.sources[0]
        if (!chosen) return { status: 'no-inventory' as const }
        const inventory = await inventoryService.load(chosen)
        if (inventory.status === 'vault-locked') return { status: 'vault-locked' as const }
        if (inventory.status !== 'ok') {
          return {
            status: 'failed' as const,
            message: inventory.status === 'error' ? inventory.message : inventory.status,
          }
        }
        if (!(host in inventory.model.hosts)) return { status: 'unknown-host' as const }
        const model = await modelService.modelWithVaultNames(vaultNamesOf)
        return {
          status: 'ok' as const,
          resolution: resolveHost(model, inventory.model, host, play),
        }
      }),
    appliesTo: ({ path, name }) =>
      filesCall(async () => {
        const sources = await inventoryService.sources().catch(() => undefined)
        const chosen = sources?.preferred ?? sources?.sources[0]
        const inventory = chosen ? await inventoryService.load(chosen) : undefined
        if (inventory?.status !== 'ok') return { status: 'none' as const }
        const result = appliesTo(await modelService.model(), inventory.model, path, name)
        return result ? { status: 'ok' as const, ...result } : { status: 'none' as const }
      }),
    lookup: ({ name }) => filesCall(async () => lookup(await modelService.model(), name)),
  },

  docs: {
    variables: () =>
      filesCall(async () => {
        const root = (await (await getProjects()).current())?.path
        return root ? buildVariableDocs(root) : {}
      }),
    export: ({ readme, html, outDir }) =>
      filesCall(async () => {
        const project = (await getProjects()).current()
        const root = (await project)?.path
        if (!root) throw new IpcFailure('invalid-input', 'No project is open.')
        // The folder is inside the project: the window may not write anywhere else.
        const folder = outDir === undefined ? undefined : normaliseRelative(outDir)
        if (folder !== undefined) await resolveInside(root, folder)
        const language = (await getSettings()).get().language
        const result = await exportDocs(root, basename(root), {
          readme,
          html,
          language,
          ...(folder !== undefined && { outDir: folder }),
        })
        return { readmes: result.readmes, html: result.html, htmlDir: result.htmlDir }
      }),
  },

  learn: {
    createExample: () =>
      filesCall(() => copyExampleProject(exampleProjectDir(), exampleParentDir())),
  },

  roles: {
    create: (request) =>
      filesCall(async () => {
        if (checkRequest(request).length > 0)
          throw new IpcFailure('invalid-input', 'The answers are not valid.')
        const language = (await getSettings()).get().language
        return workspace.createGeneratedRole(request.name, generateRole(request, language))
      }),
    dockerAvailable: () => filesCall(() => dockerAvailable()),
  },

  check: {
    lint: ({ target }) => filesCall(() => checkService.lint(target)),
    secrets: ({ path, paths }) => filesCall(() => secretsService.scan(path, paths)),
    hookStatus: () => filesCall(() => hookService.status()),
    installHook: () => filesCall(() => hookService.install()),
    removeHook: () => filesCall(() => hookService.remove()),
    encryptSecret: ({ path, line, id }) => filesCall(() => secretsService.encrypt(path, line, id)),
    ignoreSecret: ({ path, rule, reason }) =>
      filesCall(() => secretsService.ignore(path, rule, reason)),
    syntax: ({ playbook }) => filesCall(() => checkService.syntax(playbook)),
  },

  inventory: {
    sources: () => filesCall(() => inventoryService.sources()),
    load: ({ source }) => filesCall(() => inventoryService.load(source)),
    preview: ({ source, change }) => filesCall(() => inventoryEditor.preview(source, change)),
    apply: ({ source, change }) => filesCall(() => inventoryEditor.apply(source, change)),
    convert: ({ source }) => filesCall(() => inventoryEditor.convert(source)),
    testConnection: ({ source, pattern }, sink, signal) =>
      filesCall(() =>
        testConnection(
          {
            getRoot: async () => (await (await getProjects()).current())?.path,
            controller: getController,
            locateTool,
            toolEnv: getToolEnv,
            vault: vaultService,
            callbackPluginsDir: callbackPluginsDir(),
          },
          source,
          pattern,
          sink.next,
          signal,
        ),
      ),
  },

  lsp: {
    openDocument: ({ path, text, version }) =>
      filesCall(() => lspService.openDocument(path, text, version)),
    changeDocument: ({ path, text, version }) =>
      filesCall(() => lspService.changeDocument(path, text, version)),
    saveDocument: ({ path }) => filesCall(() => lspService.saveDocument(path)),
    closeDocument: ({ path }) => filesCall(() => lspService.closeDocument(path)),
    hover: ({ path, line, column }) => filesCall(() => lspService.hover(path, line, column)),
    complete: ({ path, line, column }) => filesCall(() => lspService.complete(path, line, column)),
    definition: ({ path, line, column }) =>
      filesCall(() => lspService.definition(path, line, column)),
    events: async (_input, sink, signal) => {
      const unsubscribe = lspService.subscribe((event) => sink.next(event))
      await new Promise<void>((resolve) =>
        signal.addEventListener('abort', () => resolve(), { once: true }),
      )
      unsubscribe()
    },
  },

  settings: {
    get: async () => toUserSettings((await getSettings()).get()),
    update: async ({
      theme,
      language,
      ansibleBinDir,
      trimTrailingWhitespace,
      renderDocBlocks,
      autoSave,
      autoSaveDelayMs,
      runInTray,
      autostart,
      monitorAlerts,
      monitorLimits,
      recordingRetentionDays,
      runHistoryDays,
      aiSearch,
      gitAutoFetch,
      learnMode,
      explorerWidth,
    }) => {
      const settings = await getSettings()
      if (ansibleBinDir) {
        if (!isAbsolute(ansibleBinDir))
          throw new IpcFailure('invalid-input', 'The folder must be an absolute path.')
        if (!(await isDirectory(ansibleBinDir)))
          throw new IpcFailure('not-found', 'The folder does not exist.')
      }
      const stored = await settings.update({
        ...(theme !== undefined && { theme }),
        ...(language !== undefined && { language }),
        ...(trimTrailingWhitespace !== undefined && { trimTrailingWhitespace }),
        ...(renderDocBlocks !== undefined && { renderDocBlocks }),
        ...(autoSave !== undefined && { autoSave }),
        ...(autoSaveDelayMs !== undefined && { autoSaveDelayMs }),
        ...(runInTray !== undefined && { runInTray }),
        ...(autostart !== undefined && { autostart }),
        ...(monitorAlerts !== undefined && { monitorAlerts }),
        ...(monitorLimits !== undefined && { monitorLimits }),
        ...(recordingRetentionDays !== undefined && { recordingRetentionDays }),
        ...(runHistoryDays !== undefined && { runHistoryDays }),
        ...(aiSearch !== undefined && { aiSearch }),
        ...(gitAutoFetch !== undefined && { gitAutoFetch }),
        ...(learnMode !== undefined && { learnMode }),
        ...(explorerWidth !== undefined && { explorerWidth }),
        // null removes the setting, undefined leaves it alone.
        ...(ansibleBinDir !== undefined && { ansibleBinDir: ansibleBinDir ?? undefined }),
      })
      // The window frame follows the app theme, not the system one.
      if (theme !== undefined) applyNativeTheme(stored.theme)
      // Switching the AI search off lets go of the memory of the model at once.
      if (aiSearch === false) aiService.stop()
      if (aiSearch !== undefined) aiSearchService.setEnabled(aiSearch)
      settingsListener?.(stored)
      return toUserSettings(stored)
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
