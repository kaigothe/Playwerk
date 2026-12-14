import { create } from 'zustand'
import { planTaskInsert } from '@shared/task-insert'
import type { IpcErrorCode } from '@shared/ipc/contract'
import { languageFor } from '@renderer/editor/languages'
import { pathHasErrors } from '@renderer/editor/file-errors'
import { applyMarkers } from '@renderer/editor/lsp-markers'
import {
  documentChanged,
  documentClosed,
  documentOpened,
  serverHasCaughtUp,
  documentSaved,
} from '@renderer/editor/lsp-sync'
import { getRuntime } from '@renderer/editor/runtime'
import { IpcCallError, unwrap } from '@renderer/lib/ipc'
import { useInventoryStore } from './inventory-store'
import { useCheckStore } from './check-store'
import { useLspStore } from './lsp-store'
import { useDocsStore } from './docs-store'
import { useSecretsStore } from './secrets-store'
import { useSettingsStore } from './settings-store'
import { useTemplateStore } from './template-store'
import { useNavigationStore } from './navigation-store'
import { useVaultStore } from './vault-store'

/** `vault`: encrypted, its vault is locked. `vault-wrong`: the password we have does not fit. */
export type TabStatus =
  'loading' | 'text' | 'vault' | 'vault-wrong' | 'binary' | 'too-large' | 'error'

export interface EditorTab {
  id: string
  /** Path relative to the project; changes when the file is renamed. */
  path: string
  name: string
  status: TabStatus
  /** Modification time of the file when the text was read or last saved. */
  mtimeMs: number
  bom: boolean
  /** The text differs from what is on disk. */
  dirty: boolean
  /** The file changed on disk behind the editor's back, or is gone. */
  external: 'none' | 'changed' | 'deleted'
  saving: boolean
  /** The vault ID, for an encrypted file: its text is decrypted in memory and saved encrypted. */
  vaultId: string | undefined
  error: IpcErrorCode | undefined
}

/** Where to put the cursor when a file is opened (from the error list, the host explorer, ...). */
export interface JumpTarget {
  line: number
  column?: number
  /** Select the lines from `line` to here (a whole block). */
  endLine?: number
  /** Take the keyboard focus into the editor. On unless said otherwise. */
  focus?: boolean
}

interface EditorState {
  tabs: EditorTab[]
  activeId: string | undefined
  /** A tab whose closing waits for the user (it has unsaved changes). */
  closing: string | undefined
  /** A jump that the editor has not carried out yet. */
  jump: { tabId: string; target: JumpTarget; serial: number } | undefined

  /** Opens a file in a tab (or shows the tab it is in) and optionally puts the cursor on a line. */
  openFile: (path: string, target?: JumpTarget) => Promise<void>
  activate: (id: string) => void
  /** Closes at once when the tab is clean; otherwise asks. */
  requestClose: (id: string) => void
  cancelClose: () => void
  closeTab: (id: string) => void
  save: (id: string) => Promise<boolean>
  /** Saves although the file changed on disk, replacing that change. */
  overwrite: (id: string) => Promise<boolean>
  /** Takes the text from disk, dropping local changes. */
  reload: (id: string) => Promise<void>
  /** Window lost focus: saves the changed files when the setting asks for it. */
  windowBlurred: () => void
  /** Where the cursor was last in each tab (the editor is not on screen while another area is open). */
  cursors: Record<string, { line: number; column: number }>
  setCursor: (tabId: string, line: number, column: number) => void
  /** Puts a task (YAML at indent 0) into the active file at the cursor; says why when it cannot. */
  insertTask: (snippet: string) => Promise<'inserted' | 'no-file' | 'not-yaml'>
  /** Which view of a YAML file is shown: the text, or the building blocks (M4-02). */
  view: 'editor' | 'builder' | 'split'
  setView: (view: 'editor' | 'builder' | 'split') => void
  /** Shows lines in the editor without taking the focus (the builder's selection). */
  revealLines: (tabId: string, line: number, endLine: number) => void
  /** Goes up with every change of a text (typing, undo, the building blocks); the builder reads again then. */
  versions: Record<string, number>
  /** The text of a tab as it is now. */
  readText: (tabId: string) => Promise<string | undefined>
  /** Makes the text of a tab this one, as one edit that the user can undo; false when it cannot be done. */
  applyText: (tabId: string, text: string) => Promise<boolean>
  /** Looks at which open files changed on disk. */
  checkExternal: () => Promise<void>
  /** A file or folder was renamed; its tabs follow. */
  renamePath: (from: string, to: string) => void
  consumeJump: () => void
  hasUnsaved: () => boolean
  /** Closes everything without asking (another project was opened). */
  resetAll: () => void
}

let nextTab = 1
let jumpSerial = 1

function codeOf(error: unknown): IpcErrorCode {
  if (error instanceof IpcCallError) return error.code
  console.error('Editor call failed', error)
  return 'internal'
}

const nameOf = (path: string): string => path.split('/').pop() ?? path

type Loaded =
  | { kind: 'text'; content: string; mtimeMs: number; bom: boolean; vaultId: string | undefined }
  | { kind: 'vault' | 'vault-wrong'; mtimeMs: number; vaultId: string }
  | { kind: 'binary' | 'too-large'; mtimeMs: number }

/** Reads a file for a tab; an encrypted file is decrypted when its vault is unlocked. */
async function readForTab(path: string): Promise<Loaded> {
  const file = await unwrap(window.playwerk.workspace.readFile({ path }))
  if (file.kind === 'text') {
    return {
      kind: 'text',
      content: file.content,
      mtimeMs: file.mtimeMs,
      bom: file.bom,
      vaultId: undefined,
    }
  }
  if (file.kind !== 'vault') return { kind: file.kind, mtimeMs: file.mtimeMs }
  const vault = await unwrap(window.playwerk.vault.readFile({ path }))
  switch (vault.status) {
    case 'ok':
      return {
        kind: 'text',
        content: vault.content,
        mtimeMs: vault.mtimeMs,
        bom: false,
        vaultId: vault.id,
      }
    case 'locked':
      return { kind: 'vault', mtimeMs: file.mtimeMs, vaultId: vault.id }
    case 'wrong-password':
      return { kind: 'vault-wrong', mtimeMs: file.mtimeMs, vaultId: vault.id }
    default:
      return { kind: 'binary', mtimeMs: file.mtimeMs }
  }
}

/** The longest auto save waits for the language server to report on a changed file before it writes. */
const LSP_MAX_WAIT_MS = 5000

export const useEditorStore = create<EditorState>()((set, get) => {
  const patch = (id: string, changes: Partial<EditorTab>) =>
    set((state) => ({
      tabs: state.tabs.map((tab) => (tab.id === id ? { ...tab, ...changes } : tab)),
    }))
  const find = (id: string) => get().tabs.find((tab) => tab.id === id)

  const subscribedTo = new WeakSet<object>()
  /** Keeps `dirty` of the tabs in step with the models; once per set of models. */
  const subscribe = async () => {
    const { models } = await getRuntime()
    if (subscribedTo.has(models)) return
    subscribedTo.add(models)
    models.onDirtyChange((id, dirty) => patch(id, { dirty }))
    // The language server follows what is typed.
    models.onContentChange((id) => {
      set((state) => ({ versions: { ...state.versions, [id]: (state.versions[id] ?? 0) + 1 } }))
      const tab = find(id)
      if (!tab || tab.status !== 'text' || tab.vaultId !== undefined) return
      scheduleAutoSave(id)
      documentChanged(tab.path, () => {
        const current = find(id)
        return current && models.has(id)
          ? { text: models.getValue(id), version: models.getVersion(id) }
          : undefined
      })
    })
  }

  /* ---------- auto-save ---------- */
  const autoTimers = new Map<string, ReturnType<typeof setTimeout>>()
  const autoSaveMode = () => useSettingsStore.getState().settings?.autoSave ?? 'off'

  /** Saves a tab by itself if it has changes, is a plain text file and nobody else changed it on disk. */
  const autoSave = (id: string): void => {
    const tab = find(id)
    if (!tab || tab.status !== 'text' || tab.vaultId !== undefined) return
    if (!tab.dirty || tab.saving || tab.external !== 'none' || tab.error) return
    // With "only when there are no errors" a file with an error stays as it is until it is fixed.
    if (useSettingsStore.getState().settings?.autoSaveWhenNoErrors) {
      if (pathHasErrors(tab.path)) return
      // The server may not have reported an error for the text yet: wait for it, then look again.
      const lsp = useLspStore.getState()
      if (
        lsp.status.state === 'ready' &&
        !serverHasCaughtUp(tab.path, lsp.reportedAt[tab.path], LSP_MAX_WAIT_MS)
      ) {
        clearTimeout(autoTimers.get(id))
        autoTimers.set(
          id,
          setTimeout(() => {
            autoTimers.delete(id)
            autoSave(id)
          }, 200),
        )
        return
      }
    }
    void write(id, true, true)
  }

  const scheduleAutoSave = (id: string): void => {
    clearTimeout(autoTimers.get(id))
    autoTimers.delete(id)
    if (autoSaveMode() !== 'afterDelay') return
    const delay = useSettingsStore.getState().settings?.autoSaveDelayMs ?? 1000
    autoTimers.set(
      id,
      setTimeout(() => {
        autoTimers.delete(id)
        if (autoSaveMode() === 'afterDelay') autoSave(id)
      }, delay),
    )
  }

  // The last error of a file is fixed: save it again by the rules of the mode (after a pause: after
  // the next pause), as the findings only change after the typing that fixed them.
  const watchFindings = () => {
    const recheck = () => {
      if (!useSettingsStore.getState().settings?.autoSaveWhenNoErrors) return
      for (const tab of get().tabs)
        // A timer that is already running (the wait for the server) is left alone.
        if (tab.dirty && !autoTimers.has(tab.id) && !pathHasErrors(tab.path))
          scheduleAutoSave(tab.id)
    }
    useLspStore.subscribe((state, previous) => {
      if (state.diagnostics !== previous.diagnostics) recheck()
    })
    useCheckStore.subscribe((state, previous) => {
      if (state.findings !== previous.findings) recheck()
    })
    useSecretsStore.subscribe((state, previous) => {
      if (state.findings !== previous.findings) recheck()
    })
  }
  watchFindings()

  const loadInto = async (id: string, path: string): Promise<void> => {
    try {
      const file = await readForTab(path)
      const common = { mtimeMs: file.mtimeMs, error: undefined, external: 'none' as const }
      if (file.kind !== 'text') {
        patch(id, {
          ...common,
          status: file.kind,
          vaultId: 'vaultId' in file ? file.vaultId : undefined,
        })
        if (file.kind === 'vault') useVaultStore.getState().ask(file.vaultId)
        return
      }
      const { models } = await getRuntime()
      await subscribe()
      models.create(id, file.content, languageFor(path))
      patch(id, { ...common, status: 'text', bom: file.bom, dirty: false, vaultId: file.vaultId })
      // The language server never sees decrypted text.
      if (file.vaultId === undefined) {
        documentOpened(path, file.content, models.getVersion(id))
        void applyMarkers(path)
      }
      // Loading Monaco can take a while, and a tab that is still loading is skipped when files
      // are checked: look once more for what changed on disk in the meantime.
      void get().checkExternal()
    } catch (error) {
      patch(id, { status: 'error', error: codeOf(error) })
    }
  }

  /**
   * `automatic`: saved by the auto-save setting, not by the user. The tidy-up is left out then,
   * so it does not take a space the user is just typing.
   */
  const write = async (
    id: string,
    withExpectedTime: boolean,
    automatic = false,
  ): Promise<boolean> => {
    const tab = find(id)
    if (!tab || tab.status !== 'text' || tab.saving) return false
    const { models } = await getRuntime()
    // The lint complains about spaces at the end of a line and a missing line break at the end of
    // the file; neither carries meaning in these files.
    if (
      !automatic &&
      useSettingsStore.getState().settings?.trimTrailingWhitespace !== false &&
      ['yaml', 'ini', 'shell'].includes(languageFor(tab.path))
    ) {
      models.trimTrailingWhitespace?.(id)
      models.ensureFinalNewline?.(id)
    }
    patch(id, { saving: true })
    try {
      const expected = withExpectedTime ? { expectedMtimeMs: tab.mtimeMs } : {}
      const result = await unwrap(
        tab.vaultId !== undefined
          ? window.playwerk.vault.writeFile({
              path: tab.path,
              content: models.getValue(id),
              ...expected,
            })
          : window.playwerk.workspace.writeFile({
              path: tab.path,
              content: models.getValue(id),
              ...expected,
              bom: tab.bom,
            }),
      )
      models.markSaved(id)
      // A template that is shown rendered is rendered again from what was saved.
      useTemplateStore
        .getState()
        .fileSaved(tab.path, useNavigationStore.getState().editorPanel === 'preview')
      if (tab.vaultId === undefined) documentSaved(tab.path)
      useInventoryStore.getState().fileSaved(tab.path)
      // Documentation may have changed with the file.
      useDocsStore.getState().invalidate()
      // Secrets are looked for in what was just saved; an encrypted file has none in the clear.
      if (tab.vaultId === undefined) void useSecretsStore.getState().scanFile(tab.path)
      // The findings of a lint of exactly this file are out of date now: look again (after the
      // lint that is running, if one is).
      const check = useCheckStore.getState()
      const lintOfThisFile =
        check.target.lint === tab.path ||
        (check.running === 'lint' && check.runningTarget === tab.path)
      if (tab.vaultId === undefined && lintOfThisFile) void check.lint(tab.path)
      patch(id, {
        mtimeMs: result.mtimeMs,
        saving: false,
        dirty: false,
        external: 'none',
        error: undefined,
      })
      return true
    } catch (error) {
      const code = codeOf(error)
      // Someone else wrote the file: the tab says so and lets the user decide.
      patch(id, {
        saving: false,
        error: code,
        ...(code === 'conflict' && { external: 'changed' as const }),
      })
      return false
    }
  }

  return {
    tabs: [],
    activeId: undefined,
    closing: undefined,
    jump: undefined,
    cursors: {},
    view: 'editor',
    setView: (view) => set({ view }),
    revealLines: (tabId, line, endLine) =>
      set({
        jump: { tabId, target: { line, endLine, focus: false }, serial: jumpSerial++ },
      }),
    versions: {},

    async readText(tabId) {
      const { models } = await getRuntime()
      return models.has(tabId) ? models.getValue(tabId) : undefined
    },

    async applyText(tabId, text) {
      const tab = find(tabId)
      if (!tab || tab.status !== 'text') return false
      const { models } = await getRuntime()
      if (!models.setText || !models.has(tabId)) return false
      models.setText(tabId, text)
      return true
    },

    setCursor: (tabId, line, column) =>
      set((state) => ({ cursors: { ...state.cursors, [tabId]: { line, column } } })),

    async insertTask(snippet) {
      const tab = get().tabs.find((candidate) => candidate.id === get().activeId)
      if (!tab || tab.status !== 'text' || tab.vaultId !== undefined) return 'no-file'
      if (languageFor(tab.path) !== 'yaml') return 'not-yaml'
      const { models } = await getRuntime()
      if (!models.insertText || !models.has(tab.id)) return 'no-file'
      const text = models.getValue(tab.id)
      // Without a known cursor the task goes to the end of the file.
      const line = get().cursors[tab.id]?.line ?? text.split('\n').length
      const plan = planTaskInsert(text, line, snippet)
      models.insertText(tab.id, plan.line, plan.text, plan.atEnd)
      set((state) => ({
        jump: { tabId: tab.id, target: { line: plan.firstLine }, serial: jumpSerial++ },
        cursors: { ...state.cursors, [tab.id]: { line: plan.firstLine, column: 1 } },
      }))
      return 'inserted'
    },

    async openFile(path, target) {
      const existing = get().tabs.find((tab) => tab.path === path)
      const jump = (tabId: string) =>
        target ? { tabId, target, serial: jumpSerial++ } : get().jump
      if (existing) {
        set({ activeId: existing.id, jump: jump(existing.id) })
        return
      }

      const id = `tab${nextTab++}`
      const tab: EditorTab = {
        id,
        path,
        name: nameOf(path),
        status: 'loading',
        mtimeMs: 0,
        bom: false,
        dirty: false,
        external: 'none',
        saving: false,
        vaultId: undefined,
        error: undefined,
      }
      set((state) => ({ tabs: [...state.tabs, tab], activeId: id, jump: jump(id) }))
      await loadInto(id, path)
    },

    activate: (id) => {
      const previous = get().activeId
      set({ activeId: id })
      // Choosing another file counts as leaving the first one.
      if (previous && previous !== id && autoSaveMode() === 'onFocusChange') autoSave(previous)
    },

    windowBlurred() {
      const mode = autoSaveMode()
      if (mode !== 'onFocusChange' && mode !== 'onWindowChange') return
      for (const tab of get().tabs) autoSave(tab.id)
    },

    requestClose(id) {
      const tab = find(id)
      if (!tab) return
      if (tab.dirty && autoSaveMode() !== 'off') {
        // With auto-save a changed file is saved on its way out, not asked about.
        const lone = tab.status === 'text' && tab.vaultId === undefined && tab.external === 'none'
        if (lone) {
          void write(id, true, true).then((saved) => {
            if (saved) get().closeTab(id)
            else set({ closing: id })
          })
          return
        }
      }
      if (tab.dirty) set({ closing: id })
      else get().closeTab(id)
    },

    cancelClose: () => set({ closing: undefined }),

    closeTab(id) {
      const closing = find(id)
      if (closing?.status === 'text' && closing.vaultId === undefined) documentClosed(closing.path)
      void getRuntime().then(({ models }) => models.dispose(id))
      set((state) => {
        const index = state.tabs.findIndex((tab) => tab.id === id)
        const tabs = state.tabs.filter((tab) => tab.id !== id)
        // The tab next to the closed one becomes active.
        const neighbour = tabs[Math.min(index, tabs.length - 1)]
        return {
          tabs,
          closing: state.closing === id ? undefined : state.closing,
          activeId: state.activeId === id ? neighbour?.id : state.activeId,
        }
      })
    },

    save: (id) => write(id, true),
    overwrite: (id) => write(id, false),

    async reload(id) {
      const tab = find(id)
      if (!tab) return
      try {
        const file = await readForTab(tab.path)
        if (file.kind !== 'text') {
          // It became something that cannot be shown as text; the tab follows.
          const { models } = await getRuntime()
          if (tab.status === 'text' && models.has(id)) models.dispose(id)
          if (tab.status === 'text' && tab.vaultId === undefined) documentClosed(tab.path)
          patch(id, {
            status: file.kind,
            mtimeMs: file.mtimeMs,
            external: 'none',
            dirty: false,
            vaultId: 'vaultId' in file ? file.vaultId : undefined,
          })
          return
        }
        const { models } = await getRuntime()
        if (models.has(id)) {
          models.replace(id, file.content)
        } else {
          // A file that could not be shown as text is text now.
          await subscribe()
          models.create(id, file.content, languageFor(tab.path))
        }
        patch(id, {
          status: 'text',
          vaultId: file.vaultId,
          mtimeMs: file.mtimeMs,
          bom: file.bom,
          external: 'none',
          dirty: false,
          error: undefined,
        })
      } catch (error) {
        const code = codeOf(error)
        patch(id, code === 'not-found' ? { external: 'deleted' } : { error: code })
      }
    },

    async checkExternal() {
      const tabs = get().tabs.filter((tab) => tab.status !== 'loading' && tab.status !== 'error')
      if (tabs.length === 0) return
      let stats
      try {
        stats = await unwrap(window.playwerk.workspace.stat({ paths: tabs.map((tab) => tab.path) }))
      } catch (error) {
        console.error('Could not look for changed files', error)
        return
      }

      for (const tab of tabs) {
        const current = find(tab.id)
        // A save in progress changes the time itself; its result is handled there.
        if (!current || current.saving) continue
        const stat = stats[tab.path]
        if (stat === undefined) continue
        if (stat === null) {
          if (current.external !== 'deleted') patch(tab.id, { external: 'deleted' })
        } else if (stat.mtimeMs !== current.mtimeMs) {
          // Changed on disk. Clean tab: take the new text. Edited tab: ask.
          if (current.dirty || current.status !== 'text') {
            if (current.status === 'text') patch(tab.id, { external: 'changed' })
            else await get().reload(tab.id)
          } else {
            await get().reload(tab.id)
          }
        } else if (current.external === 'deleted') {
          // The file is back.
          patch(tab.id, { external: 'none' })
        }
      }
    },

    renamePath(from, to) {
      // The server knows files by path: the renamed ones are closed under the old name and opened under the new.
      const renamed = get().tabs.filter(
        (tab) =>
          tab.status === 'text' &&
          tab.vaultId === undefined &&
          (tab.path === from || tab.path.startsWith(`${from}/`)),
      )
      const moved = (path: string): string | undefined => {
        if (path === from) return to
        return path.startsWith(`${from}/`) ? `${to}${path.slice(from.length)}` : undefined
      }
      for (const tab of renamed) documentClosed(tab.path)
      set((state) => ({
        tabs: state.tabs.map((tab) => {
          const path = moved(tab.path)
          return path === undefined ? tab : { ...tab, path, name: nameOf(path) }
        }),
      }))
      if (renamed.length > 0) {
        void getRuntime().then(({ models }) => {
          for (const tab of renamed) {
            const now = find(tab.id)
            if (now && models.has(now.id)) {
              documentOpened(now.path, models.getValue(now.id), models.getVersion(now.id))
              void applyMarkers(now.path)
            }
          }
        })
      }
    },

    consumeJump: () => set({ jump: undefined }),

    hasUnsaved: () => get().tabs.some((tab) => tab.dirty),

    resetAll() {
      const ids = get().tabs.map((tab) => tab.id)
      for (const tab of get().tabs) {
        if (tab.status === 'text' && tab.vaultId === undefined) documentClosed(tab.path)
      }
      if (ids.length > 0)
        void getRuntime().then(({ models }) => ids.forEach((id) => models.dispose(id)))
      set({ tabs: [], activeId: undefined, closing: undefined, jump: undefined, cursors: {} })
    },
  }
})

/*
 * Locking a vault hides the text of its files again; unlocking shows the files that waited.
 * A tab with unsaved changes keeps its text (the user's work is not thrown away by a lock).
 */
useVaultStore.subscribe((state, previous) => {
  if (!state.status) return
  const unlocked = new Set(state.status.ids.filter((id) => id.unlocked).map((id) => id.id))
  const wasUnlocked = new Set(
    previous.status?.ids.filter((id) => id.unlocked).map((id) => id.id) ?? [],
  )
  const { tabs, reload } = useEditorStore.getState()
  for (const tab of tabs) {
    if (tab.vaultId === undefined) continue
    if ((tab.status === 'vault' || tab.status === 'vault-wrong') && unlocked.has(tab.vaultId)) {
      void reload(tab.id)
    } else if (
      tab.status === 'text' &&
      !tab.dirty &&
      wasUnlocked.has(tab.vaultId) &&
      !unlocked.has(tab.vaultId)
    ) {
      void reload(tab.id)
    }
  }
})
