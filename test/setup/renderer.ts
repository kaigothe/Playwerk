import '@testing-library/jest-dom/vitest'
import { afterEach, vi } from 'vitest'
import { cleanup } from '@testing-library/react'
import type { IpcClient, PlatformApi } from '@shared/ipc/contract'
import '@renderer/i18n'

/**
 * Stand-in for the preload API; renderer unit tests never talk to a real main process.
 * Tests can replace single functions with vi.spyOn(window.playwerk.app, 'getInfo').
 */
const playwerk: IpcClient & PlatformApi = {
  files: { pathForFile: () => '' },
  project: {
    current: () => Promise.resolve({ ok: true, value: null }),
    open: () => Promise.resolve({ ok: true, value: null }),
    openPath: () =>
      Promise.resolve({ ok: false, error: { code: 'not-found', message: 'not mocked' } }),
    chooseParent: () => Promise.resolve({ ok: true, value: null }),
    create: () =>
      Promise.resolve({ ok: false, error: { code: 'not-found', message: 'not mocked' } }),
    close: () => Promise.resolve({ ok: true, value: undefined }),
    recent: () => Promise.resolve({ ok: true, value: [] }),
    saveMonitoredHosts: () =>
      Promise.resolve({ ok: false, error: { code: 'not-found', message: 'not mocked' } }),
    saveDrift: () =>
      Promise.resolve({ ok: false, error: { code: 'not-found', message: 'not mocked' } }),
    saveEnvironments: () =>
      Promise.resolve({ ok: false, error: { code: 'not-found', message: 'not mocked' } }),
  },
  workspace: {
    list: () => Promise.resolve({ ok: true, value: { dir: '', entries: [], truncated: false } }),
    paths: () => Promise.resolve({ ok: true, value: [] }),
    create: () => Promise.resolve({ ok: true, value: undefined }),
    rename: () => Promise.resolve({ ok: true, value: undefined }),
    copy: () => Promise.resolve({ ok: true, value: undefined }),
    createRole: () => Promise.resolve({ ok: true, value: undefined }),
    trash: () => Promise.resolve({ ok: true, value: undefined }),
    reveal: () => Promise.resolve({ ok: true, value: undefined }),
    readFile: () =>
      Promise.resolve({
        ok: true,
        value: { kind: 'text', content: '', mtimeMs: 1, size: 0, bom: false },
      }),
    writeFile: () => Promise.resolve({ ok: true, value: { mtimeMs: 2, size: 0 } }),
    stat: () => Promise.resolve({ ok: true, value: {} }),
    watch: () => () => undefined,
  },
  monitor: {
    series: () =>
      Promise.resolve({
        ok: true,
        value: { host: '', from: 0, to: 0, intervalMs: 300000, points: [] },
      }),
    measureNow: () => Promise.resolve({ ok: true, value: undefined }),
  },
  system: {
    sample: () => Promise.resolve({ ok: true, value: { status: 'unreadable' } }),
  },
  recordings: {
    list: () => Promise.resolve({ ok: true, value: [] }),
    read: () => Promise.resolve({ ok: true, value: { status: 'gone' } }),
    remove: () => Promise.resolve({ ok: true, value: undefined }),
    export: () => Promise.resolve({ ok: true, value: { status: 'gone' } }),
  },
  terminal: {
    open: () => () => undefined,
    record: () => Promise.resolve({ ok: true, value: false }),
    write: () => Promise.resolve({ ok: true, value: undefined }),
    resize: () => Promise.resolve({ ok: true, value: undefined }),
    answer: () => Promise.resolve({ ok: true, value: undefined }),
    connection: () => Promise.resolve({ ok: true, value: { status: 'no-inventory' } }),
    connected: () => Promise.resolve({ ok: true, value: [] }),
    connections: () => () => undefined,
    disconnect: () => Promise.resolve({ ok: true, value: undefined }),
  },
  git: {
    fetch: () => () => undefined,
    pull: () => () => undefined,
    push: () => () => undefined,
    identity: () => Promise.resolve({ ok: true, value: {} }),
    setIdentity: () => Promise.resolve({ ok: true, value: undefined }),
    status: () => Promise.resolve({ ok: true, value: { isRepo: false, files: {}, dirtyDirs: [] } }),
    commit: () => Promise.resolve({ ok: true, value: { sha: 'abc' } }),
    undoCommit: () => Promise.resolve({ ok: true, value: undefined }),
    head: () => Promise.resolve({ ok: true, value: { status: 'no-repo' } }),
    discard: () => Promise.resolve({ ok: true, value: undefined }),
    ignore: () => Promise.resolve({ ok: true, value: undefined }),
    changes: () => Promise.resolve({ ok: true, value: { status: 'no-repo' } }),
    diff: () => Promise.resolve({ ok: true, value: { status: 'no-repo' } }),
    log: () => Promise.resolve({ ok: true, value: { status: 'no-repo' } }),
    revert: () => Promise.resolve({ ok: true, value: { sha: 'abc' } }),
    commitFiles: () => Promise.resolve({ ok: true, value: { status: 'no-repo' } }),
    commitDiff: () => Promise.resolve({ ok: true, value: { status: 'no-repo' } }),
    overview: () => Promise.resolve({ ok: true, value: { status: 'no-repo' } }),
    vaultDiff: () => Promise.resolve({ ok: true, value: { status: 'plain' } }),
    markResolved: () => Promise.resolve({ ok: true, value: undefined }),
    continueOperation: () => Promise.resolve({ ok: true, value: { status: 'done' } }),
    abortOperation: () => Promise.resolve({ ok: true, value: undefined }),
    mergeBranch: () => Promise.resolve({ ok: true, value: { status: 'done' } }),
    setupInfo: () =>
      Promise.resolve({
        ok: true,
        value: {
          defaultBranch: 'main',
          identity: { name: 'T', email: 't@example.com' },
          hasRepo: false,
          hasCommits: false,
          hasRemote: false,
        },
      }),
    setup: () =>
      Promise.resolve({ ok: true, value: { status: 'done', steps: ['init'], sha: 'abc' } }),
    checkRemote: () => Promise.resolve({ ok: true, value: { state: 'empty' } }),
    connectRemote: () =>
      Promise.resolve({ ok: true, value: { published: false, url: 'https://example.com/x.git' } }),
    switchBranch: () => Promise.resolve({ ok: true, value: undefined }),
    createBranch: () => Promise.resolve({ ok: true, value: undefined }),
    renameBranch: () => Promise.resolve({ ok: true, value: undefined }),
    deleteBranch: () => Promise.resolve({ ok: true, value: undefined }),
    parked: () => Promise.resolve({ ok: true, value: [] }),
    restoreParked: () => Promise.resolve({ ok: true, value: undefined }),
  },
  ai: {
    status: () => () => undefined,
    model: () => () => undefined,
    ensureModel: () =>
      Promise.resolve({
        ok: true,
        value: { state: 'absent', doneBytes: 0, totalBytes: 100, dir: '/models' },
      }),
    download: () =>
      Promise.resolve({
        ok: true,
        value: { state: 'downloading', doneBytes: 0, totalBytes: 100, dir: '/models' },
      }),
    cancelDownload: () =>
      Promise.resolve({
        ok: true,
        value: { state: 'partial', doneBytes: 10, totalBytes: 100, dir: '/models' },
      }),
    removeModel: () =>
      Promise.resolve({
        ok: true,
        value: { state: 'absent', doneBytes: 0, totalBytes: 100, dir: '/models' },
      }),
    revealModel: () => Promise.resolve({ ok: true, value: undefined }),
    selfTest: () => Promise.resolve({ ok: true, value: { status: 'no-model' } }),
  },
  refactor: {
    plan: () => Promise.resolve({ ok: false, error: { code: 'not-found', message: 'not mocked' } }),
    apply: () =>
      Promise.resolve({ ok: false, error: { code: 'not-found', message: 'not mocked' } }),
    undo: () => Promise.resolve({ ok: false, error: { code: 'not-found', message: 'not mocked' } }),
  },
  snippets: {
    list: () => Promise.resolve({ ok: true, value: { snippets: [], problems: [] } }),
    save: () => Promise.resolve({ ok: false, error: { code: 'not-found', message: 'not mocked' } }),
    remove: () => Promise.resolve({ ok: true, value: undefined }),
  },
  drift: {
    state: () =>
      Promise.resolve({ ok: true, value: { checks: [], intervalMinutes: 360, open: true } }),
    check: () => Promise.resolve({ ok: true, value: { status: 'no-checks' } }),
  },
  history: {
    list: () => Promise.resolve({ ok: true, value: { runs: [], playbooks: [], hosts: [] } }),
    detail: () => Promise.resolve({ ok: true, value: { status: 'gone' } }),
    remove: () => Promise.resolve({ ok: true, value: undefined }),
  },
  cleanup: {
    report: () =>
      Promise.resolve({ ok: true, value: { findings: [], ignored: [], incomplete: false } }),
    preview: () => Promise.resolve({ ok: true, value: { ok: true, lines: [] } }),
    remove: () => Promise.resolve({ ok: true, value: { ok: true } }),
    ignore: () => Promise.resolve({ ok: true, value: undefined }),
    unignore: () => Promise.resolve({ ok: true, value: undefined }),
  },
  vault: {
    status: () => Promise.resolve({ ok: true, value: { ids: [], storage: 'keychain' } }),
    overview: () =>
      Promise.resolve({ ok: true, value: { files: [], values: [], gaps: [], incomplete: false } }),
    unlock: () => Promise.resolve({ ok: true, value: { status: 'verified' } }),
    lock: () => Promise.resolve({ ok: true, value: { ids: [], storage: 'keychain' } }),
    readFile: () => Promise.resolve({ ok: true, value: { status: 'locked', id: 'default' } }),
    writeFile: () => Promise.resolve({ ok: true, value: { mtimeMs: 2, size: 0 } }),
    decryptValue: () => Promise.resolve({ ok: true, value: { status: 'locked', id: 'default' } }),
    encryptValue: () => Promise.resolve({ ok: true, value: { yaml: 'name: !vault |\n' } }),
  },
  run: {
    start: () => () => undefined,
    listHosts: () => Promise.resolve({ ok: true, value: { status: 'ok', hosts: [] } }),
    fingerprint: () => Promise.resolve({ ok: true, value: { value: 'x', incomplete: false } }),
    listTags: () => Promise.resolve({ ok: true, value: { status: 'ok', tags: [] } }),
  },
  library: {
    list: () => Promise.resolve({ ok: true, value: { entries: [], problems: [] } }),
    setDescription: () =>
      Promise.resolve({ ok: true, value: { status: 'ok', path: 'docs/variables.yml' } }),
  },
  live: {
    host: () => Promise.resolve({ ok: true, value: { status: 'no-inventory' } }),
    facts: () => Promise.resolve({ ok: true, value: { status: 'no-inventory' } }),
    reveal: () => Promise.resolve({ ok: true, value: { status: 'gone' } }),
  },
  model: {
    summary: () =>
      Promise.resolve({
        ok: true,
        value: {
          definitions: 0,
          usages: 0,
          variables: 0,
          dynamic: 0,
          encrypted: 0,
          problems: [],
          encryptedFiles: [],
        },
      }),
    lookup: () => Promise.resolve({ ok: true, value: { name: '', definitions: [], usages: [] } }),
    host: () => Promise.resolve({ ok: true, value: { status: 'no-inventory' } }),
    appliesTo: () => Promise.resolve({ ok: true, value: { status: 'none' } }),
  },
  docs: {
    variables: () => Promise.resolve({ ok: true, value: {} }),
    export: () =>
      Promise.resolve({ ok: true, value: { readmes: [], html: [], htmlDir: undefined } }),
  },
  learn: {
    createExample: () => Promise.resolve({ ok: true, value: '/tmp/example' }),
  },
  roles: {
    create: () => Promise.resolve({ ok: true, value: [] }),
    dockerAvailable: () => Promise.resolve({ ok: true, value: false }),
  },
  check: {
    lint: () => Promise.resolve({ ok: true, value: { status: 'ok', findings: [] } }),
    secrets: () =>
      Promise.resolve({
        ok: true,
        value: { status: 'ok', findings: [], excepted: 0, problems: [], incomplete: false },
      }),
    hookStatus: () => Promise.resolve({ ok: true, value: { status: 'none' } }),
    installHook: () => Promise.resolve({ ok: true, value: { status: 'ok' } }),
    removeHook: () => Promise.resolve({ ok: true, value: { status: 'ok' } }),
    encryptSecret: () => Promise.resolve({ ok: true, value: { status: 'changed' } }),
    ignoreSecret: () => Promise.resolve({ ok: true, value: undefined }),
    syntax: () => Promise.resolve({ ok: true, value: { status: 'ok', findings: [] } }),
  },
  inventory: {
    sources: () => Promise.resolve({ ok: true, value: { sources: [], preferred: undefined } }),
    load: () => Promise.resolve({ ok: true, value: { status: 'no-ansible' } }),
    preview: () => Promise.resolve({ ok: true, value: { status: 'ok', files: [] } }),
    apply: () => Promise.resolve({ ok: true, value: { status: 'invalid', message: '' } }),
    convert: () => Promise.resolve({ ok: true, value: { status: 'failed', message: '' } }),
    testConnection: () => () => undefined,
  },
  template: {
    render: () => Promise.resolve({ ok: true, value: { status: 'not-found' } }),
    diff: () => Promise.resolve({ ok: true, value: { status: 'not-found' } }),
    evaluate: () =>
      Promise.resolve({ ok: true, value: { status: 'error', message: 'not mocked' } }),
    context: () => Promise.resolve({ ok: true, value: { plays: [], dests: [] } }),
  },
  modules: {
    search: () =>
      Promise.resolve({
        ok: true,
        value: {
          hits: [],
          total: 0,
          collections: [],
          status: { state: 'idle' },
          ai: { state: 'off' },
        },
      }),
    detail: () => Promise.resolve({ ok: true, value: { status: 'not-found' } }),
    rebuild: () => Promise.resolve({ ok: true, value: undefined }),
    status: () => () => undefined,
    ai: () => () => undefined,
  },
  lsp: {
    openDocument: () => Promise.resolve({ ok: true, value: undefined }),
    changeDocument: () => Promise.resolve({ ok: true, value: undefined }),
    saveDocument: () => Promise.resolve({ ok: true, value: undefined }),
    closeDocument: () => Promise.resolve({ ok: true, value: undefined }),
    hover: () => Promise.resolve({ ok: true, value: null }),
    complete: () => Promise.resolve({ ok: true, value: { items: [], isIncomplete: false } }),
    definition: () => Promise.resolve({ ok: true, value: [] }),
    events: () => () => undefined,
  },
  settings: {
    get: () =>
      Promise.resolve({
        ok: true,
        value: {
          theme: 'dark',
          language: 'de',
          trimTrailingWhitespace: true,
          renderDocBlocks: true,
          autoSave: 'off',
          autoSaveDelayMs: 1000,
          autoSaveWhenNoErrors: false,
          runInTray: true,
          autostart: false,
          monitorAlerts: true,
          recordingRetentionDays: 90,
          runHistoryDays: 90,
          aiSearch: true,
          gitAutoFetch: true,
          learnMode: false,
          explorerWidth: 248,
          builderPaletteWidth: 256,
          builderPropertiesWidth: 288,
          monitorLimits: {
            disk: { enabled: true, percent: 90 },
            mem: { enabled: true, percent: 90 },
            cpu: { enabled: true, percent: 90 },
          },
        },
      }),
    update: () =>
      Promise.resolve({
        ok: true,
        value: {
          theme: 'dark',
          language: 'de',
          trimTrailingWhitespace: true,
          renderDocBlocks: true,
          autoSave: 'off',
          autoSaveDelayMs: 1000,
          autoSaveWhenNoErrors: false,
          runInTray: true,
          autostart: false,
          monitorAlerts: true,
          recordingRetentionDays: 90,
          runHistoryDays: 90,
          aiSearch: true,
          gitAutoFetch: true,
          learnMode: false,
          explorerWidth: 248,
          builderPaletteWidth: 256,
          builderPropertiesWidth: 288,
          monitorLimits: {
            disk: { enabled: true, percent: 90 },
            mem: { enabled: true, percent: 90 },
            cpu: { enabled: true, percent: 90 },
          },
        },
      }),
  },
  app: {
    navigation: () => () => undefined,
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
          controller: 'local',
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
  // Spies on window.playwerk must not leak into the next test.
  vi.restoreAllMocks()
})
