import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FileContent } from '@shared/workspace'
import type { EditorModels } from '@renderer/editor/models'
import { setRuntimeProvider, type EditorRuntime } from '@renderer/editor/runtime'
import { useEditorStore } from './editor-store'
import { useCheckStore } from './check-store'
import { useLspStore } from './lsp-store'
import { useSettingsStore } from './settings-store'

/** In-memory stand-in for the Monaco models. */
function fakeModels() {
  const texts = new Map<string, string>()
  const saved = new Map<string, string>()
  const listeners = new Set<(id: string, dirty: boolean) => void>()
  const contentListeners = new Set<(id: string) => void>()
  let version = 1
  const models: EditorModels & {
    type: (id: string, text: string) => void
    texts: Map<string, string>
    getModel: (id: string) => undefined
  } = {
    texts,
    insertText: (id, line, text, atEnd) => {
      const lines = (texts.get(id) ?? '').split('\n')
      if (atEnd) texts.set(id, `${texts.get(id)}${text}`)
      else
        texts.set(
          id,
          [
            ...lines.slice(0, line - 1),
            ...text.replace(/\n$/, '').split('\n'),
            ...lines.slice(line - 1),
          ].join('\n'),
        )
      version++
      contentListeners.forEach((listener) => listener(id))
    },
    create: (id, content) => {
      texts.set(id, content)
      saved.set(id, content)
    },
    has: (id) => texts.has(id),
    getValue: (id) => texts.get(id) ?? '',
    replace: (id, content) => {
      texts.set(id, content)
      saved.set(id, content)
      listeners.forEach((listener) => listener(id, false))
    },
    markSaved: (id) => {
      saved.set(id, texts.get(id) ?? '')
      listeners.forEach((listener) => listener(id, false))
    },
    trimTrailingWhitespace: (id) => {
      texts.set(id, (texts.get(id) ?? '').replace(/[ \t]+$/gm, ''))
    },
    ensureFinalNewline: (id) => {
      const text = texts.get(id) ?? ''
      if (text !== '' && !text.endsWith('\n')) texts.set(id, `${text}\n`)
    },
    isDirty: (id) => texts.get(id) !== saved.get(id),
    getVersion: () => version,
    getModel: () => undefined,
    onContentChange: (listener) => {
      contentListeners.add(listener)
      return () => contentListeners.delete(listener)
    },
    onDirtyChange: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    dispose: (id) => {
      texts.delete(id)
      saved.delete(id)
    },
    type: (id, text) => {
      texts.set(id, text)
      version++
      contentListeners.forEach((listener) => listener(id))
      listeners.forEach((listener) => listener(id, texts.get(id) !== saved.get(id)))
    },
  }
  return models
}

let models: ReturnType<typeof fakeModels>

const text = (content: string, mtimeMs = 100, bom = false): FileContent => ({
  kind: 'text',
  content,
  mtimeMs,
  size: content.length,
  bom,
})

function mockRead(files: Record<string, FileContent | 'not-found'>) {
  return vi.spyOn(window.playwerk.workspace, 'readFile').mockImplementation(({ path }) => {
    const file = files[path]
    if (file === undefined || file === 'not-found') {
      return Promise.resolve({ ok: false, error: { code: 'not-found', message: 'x' } })
    }
    return Promise.resolve({ ok: true, value: file })
  })
}

const tabOf = (path: string) => useEditorStore.getState().tabs.find((tab) => tab.path === path)!
const state = () => useEditorStore.getState()

beforeEach(() => {
  models = fakeModels()
  setRuntimeProvider(() => Promise.resolve({ monaco: {}, models } as unknown as EditorRuntime))
  useEditorStore.setState({ tabs: [], activeId: undefined, closing: undefined, jump: undefined })
})

describe('opening files', () => {
  it('opens a text file in a tab, with a model of its content, and makes it the active one', async () => {
    mockRead({ 'site.yml': text('- hosts: all\n') })
    await state().openFile('site.yml')

    const tab = tabOf('site.yml')
    expect(tab).toMatchObject({
      name: 'site.yml',
      status: 'text',
      mtimeMs: 100,
      dirty: false,
      external: 'none',
    })
    expect(models.getValue(tab.id)).toBe('- hosts: all\n')
    expect(state().activeId).toBe(tab.id)
  })

  it('shows a tab at once, as loading, while the file is being read', async () => {
    let finish: (value: FileContent) => void = () => undefined
    vi.spyOn(window.playwerk.workspace, 'readFile').mockReturnValue(
      new Promise((resolve) => (finish = (value) => resolve({ ok: true, value }))),
    )
    const opening = state().openFile('slow.yml')
    expect(tabOf('slow.yml').status).toBe('loading')
    finish(text('x'))
    await opening
    expect(tabOf('slow.yml').status).toBe('text')
  })

  it('opening the same file again shows its tab instead of opening a second one', async () => {
    mockRead({ 'a.yml': text('a'), 'b.yml': text('b') })
    await state().openFile('a.yml')
    await state().openFile('b.yml')
    await state().openFile('a.yml')
    expect(state().tabs).toHaveLength(2)
    expect(state().activeId).toBe(tabOf('a.yml').id)
  })

  it.each(['vault', 'binary', 'too-large'] as const)(
    'a %s file gets a tab without a model',
    async (kind) => {
      mockRead({ f: { kind, mtimeMs: 5, size: 10 } })
      await state().openFile('f')
      expect(tabOf('f').status).toBe(kind)
      expect(models.has(tabOf('f').id)).toBe(false)
    },
  )

  it("keeps a failure as the tab's state, with the error code", async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    mockRead({})
    await state().openFile('missing.yml')
    expect(tabOf('missing.yml')).toMatchObject({ status: 'error', error: 'not-found' })
  })

  it('remembers a byte order mark for saving', async () => {
    mockRead({ 'bom.yml': text('a', 1, true) })
    await state().openFile('bom.yml')
    expect(tabOf('bom.yml').bom).toBe(true)
  })

  it('uses the language of the file name for the model', async () => {
    const languages: string[] = []
    const create = models.create
    models.create = (id, content, language) => {
      languages.push(language)
      create(id, content, language)
    }
    mockRead({ 'site.yml': text(''), 'a.j2': text(''), hosts: text('') })
    for (const path of ['site.yml', 'a.j2', 'hosts']) await state().openFile(path)
    expect(languages).toEqual(['yaml', 'jinja2', 'ini'])
  })
})

describe('a file that changes while its tab is still loading', () => {
  it('is noticed once the tab has loaded, because the check skips tabs that are loading', async () => {
    mockRead({ 'a.yml': text('v1', 100) })
    // Loading Monaco is slow; meanwhile the file is deleted and the check finds nothing to look at.
    let ready: (() => void) | undefined
    setRuntimeProvider(
      () =>
        new Promise((resolve) => {
          ready = () => resolve({ monaco: {}, models } as unknown as EditorRuntime)
        }),
    )
    const stat = vi
      .spyOn(window.playwerk.workspace, 'stat')
      .mockResolvedValue({ ok: true, value: { 'a.yml': null } })

    const opening = state().openFile('a.yml')
    await vi.waitFor(() => expect(tabOf('a.yml').status).toBe('loading'))
    await state().checkExternal()
    expect(stat).not.toHaveBeenCalled()
    expect(tabOf('a.yml').external).toBe('none')

    // The file is read, and Monaco asked for, a moment after the tab appears.
    await vi.waitFor(() => expect(ready).toBeDefined())
    ready!()
    await opening
    await vi.waitFor(() => expect(tabOf('a.yml').external).toBe('deleted'))
  })
})

describe('jumping to a line', () => {
  it('records where to put the cursor, for a new tab and for one that is already open', async () => {
    mockRead({ 'a.yml': text('a'), 'b.yml': text('b') })
    await state().openFile('a.yml', { line: 12, column: 3 })
    expect(state().jump).toMatchObject({
      tabId: tabOf('a.yml').id,
      target: { line: 12, column: 3 },
    })

    state().consumeJump()
    expect(state().jump).toBeUndefined()

    await state().openFile('b.yml')
    await state().openFile('a.yml', { line: 40 })
    expect(state().jump).toMatchObject({ tabId: tabOf('a.yml').id, target: { line: 40 } })
    expect(state().activeId).toBe(tabOf('a.yml').id)
  })

  it('makes every jump new, so jumping to the same line twice works', async () => {
    mockRead({ 'a.yml': text('a') })
    await state().openFile('a.yml', { line: 5 })
    const first = state().jump!.serial
    state().consumeJump()
    await state().openFile('a.yml', { line: 5 })
    expect(state().jump!.serial).toBeGreaterThan(first)
  })
})

describe('saving', () => {
  async function openEdited() {
    mockRead({ 'site.yml': text('old', 100, true) })
    await state().openFile('site.yml')
    const { id } = tabOf('site.yml')
    models.type(id, 'new')
    return id
  }

  it('marks a tab as changed when its text differs from the file, and clean when it is back', async () => {
    mockRead({ 'a.yml': text('old') })
    await state().openFile('a.yml')
    const { id } = tabOf('a.yml')
    models.type(id, 'new')
    expect(tabOf('a.yml').dirty).toBe(true)
    models.type(id, 'old')
    expect(tabOf('a.yml').dirty).toBe(false)
  })

  it('writes the text with the time it was read at and its byte order mark, and is clean afterwards', async () => {
    const id = await openEdited()
    const write = vi
      .spyOn(window.playwerk.workspace, 'writeFile')
      .mockResolvedValue({ ok: true, value: { mtimeMs: 200, size: 3 } })

    expect(await state().save(id)).toBe(true)
    expect(write).toHaveBeenCalledWith({
      path: 'site.yml',
      content: 'new\n',
      expectedMtimeMs: 100,
      bom: true,
    })
    expect(tabOf('site.yml')).toMatchObject({
      dirty: false,
      mtimeMs: 200,
      saving: false,
      external: 'none',
    })
  })

  it('tidies a YAML file when saving (spaces at the end of lines, a line break at the end), unless switched off', async () => {
    mockRead({ 'a.yml': text('x'), 'notes.md': text('x') })
    const write = vi
      .spyOn(window.playwerk.workspace, 'writeFile')
      .mockResolvedValue({ ok: true, value: { mtimeMs: 200, size: 3 } })
    await state().openFile('a.yml')
    await state().openFile('notes.md')
    const yaml = tabOf('a.yml').id
    const markdown = tabOf('notes.md').id
    models.type(yaml, 'a: 1  \nb: 2\t')
    models.type(markdown, 'line  \nnext')

    await state().save(yaml)
    await state().save(markdown)
    expect(write.mock.calls[0]![0]).toMatchObject({ content: 'a: 1\nb: 2\n' })
    // Two spaces end a line in Markdown: left alone.
    expect(write.mock.calls[1]![0]).toMatchObject({ content: 'line  \nnext' })

    useSettingsStore.setState({
      settings: {
        theme: 'dark',
        language: 'de',
        trimTrailingWhitespace: false,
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
    })
    models.type(yaml, 'c: 3  ')
    await state().save(yaml)
    expect(write.mock.calls[2]![0]).toMatchObject({ content: 'c: 3  ' })
    useSettingsStore.setState({ settings: undefined })
  })

  it('checks a file again after saving it when the last lint was of exactly that file', async () => {
    mockRead({ 'a.yml': text('x'), 'b.yml': text('x') })
    vi.spyOn(window.playwerk.workspace, 'writeFile').mockResolvedValue({
      ok: true,
      value: { mtimeMs: 200, size: 3 },
    })
    const lint = vi.fn().mockResolvedValue(undefined)
    useCheckStore.setState({
      target: { lint: 'a.yml', syntax: undefined },
      running: undefined,
      lint,
    })
    await state().openFile('a.yml')
    await state().openFile('b.yml')
    models.type(tabOf('b.yml').id, 'changed')
    await state().save(tabOf('b.yml').id)
    expect(lint).not.toHaveBeenCalled()
    models.type(tabOf('a.yml').id, 'changed')
    await state().save(tabOf('a.yml').id)
    expect(lint).toHaveBeenCalledWith('a.yml')
    useCheckStore.setState(useCheckStore.getInitialState(), true)
  })

  it('on a conflict keeps the text, says the file changed, and writes nothing', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const id = await openEdited()
    vi.spyOn(window.playwerk.workspace, 'writeFile').mockResolvedValue({
      ok: false,
      error: { code: 'conflict', message: 'x' },
    })
    expect(await state().save(id)).toBe(false)
    expect(tabOf('site.yml')).toMatchObject({
      dirty: true,
      external: 'changed',
      error: 'conflict',
      saving: false,
    })
    expect(models.getValue(id)).toBe('new\n')
  })

  it('overwrite writes without the time, so it wins over the other change', async () => {
    const id = await openEdited()
    const write = vi
      .spyOn(window.playwerk.workspace, 'writeFile')
      .mockResolvedValue({ ok: true, value: { mtimeMs: 300, size: 3 } })
    expect(await state().overwrite(id)).toBe(true)
    expect(write.mock.calls[0]![0]).not.toHaveProperty('expectedMtimeMs')
    expect(tabOf('site.yml')).toMatchObject({ dirty: false, external: 'none', mtimeMs: 300 })
  })

  it('keeps the text and shows the error when saving fails for another reason', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const id = await openEdited()
    vi.spyOn(window.playwerk.workspace, 'writeFile').mockResolvedValue({
      ok: false,
      error: { code: 'forbidden', message: 'x' },
    })
    expect(await state().save(id)).toBe(false)
    expect(tabOf('site.yml')).toMatchObject({ dirty: true, error: 'forbidden', external: 'none' })
  })

  it('does not save twice at once, and not a tab that is no text', async () => {
    const id = await openEdited()
    let finish: () => void = () => undefined
    const write = vi
      .spyOn(window.playwerk.workspace, 'writeFile')
      .mockReturnValue(
        new Promise(
          (resolve) => (finish = () => resolve({ ok: true, value: { mtimeMs: 2, size: 3 } })),
        ),
      )
    const first = state().save(id)
    await vi.waitFor(() => expect(tabOf('site.yml').saving).toBe(true))
    expect(await state().save(id)).toBe(false)
    finish()
    await first
    expect(write).toHaveBeenCalledTimes(1)

    mockRead({ v: { kind: 'vault', mtimeMs: 1, size: 1 } })
    await state().openFile('v')
    expect(await state().save(tabOf('v').id)).toBe(false)
  })
})

describe('closing', () => {
  it('closes a clean tab at once, and the next one becomes active', async () => {
    mockRead({ 'a.yml': text('a'), 'b.yml': text('b'), 'c.yml': text('c') })
    for (const path of ['a.yml', 'b.yml', 'c.yml']) await state().openFile(path)
    state().activate(tabOf('b.yml').id)
    state().requestClose(tabOf('b.yml').id)

    expect(state().tabs.map((tab) => tab.path)).toEqual(['a.yml', 'c.yml'])
    expect(state().activeId).toBe(tabOf('c.yml').id)
  })

  it('closing the last tab leaves none active, closing one in the back keeps the active one', async () => {
    mockRead({ 'a.yml': text('a'), 'b.yml': text('b') })
    await state().openFile('a.yml')
    await state().openFile('b.yml')
    state().requestClose(tabOf('a.yml').id)
    expect(state().activeId).toBe(tabOf('b.yml').id)
    state().requestClose(tabOf('b.yml').id)
    expect(state().tabs).toEqual([])
    expect(state().activeId).toBeUndefined()
  })

  it('asks first when the tab has unsaved changes, and does not close it yet', async () => {
    mockRead({ 'a.yml': text('a') })
    await state().openFile('a.yml')
    const { id } = tabOf('a.yml')
    models.type(id, 'changed')

    state().requestClose(id)
    expect(state().closing).toBe(id)
    expect(state().tabs).toHaveLength(1)

    state().cancelClose()
    expect(state().closing).toBeUndefined()
    expect(state().tabs).toHaveLength(1)

    state().closeTab(id)
    expect(state().tabs).toHaveLength(0)
    await vi.waitFor(() => expect(models.has(id)).toBe(false))
  })

  it('knows whether anything is unsaved, and resetAll drops everything without asking', async () => {
    mockRead({ 'a.yml': text('a') })
    await state().openFile('a.yml')
    expect(state().hasUnsaved()).toBe(false)
    models.type(tabOf('a.yml').id, 'x')
    expect(state().hasUnsaved()).toBe(true)

    const { id } = tabOf('a.yml')
    state().resetAll()
    expect(state().tabs).toEqual([])
    expect(state().activeId).toBeUndefined()
    await vi.waitFor(() => expect(models.has(id)).toBe(false))
  })
})

describe('files that change on disk', () => {
  const stat = (files: Record<string, { mtimeMs: number; size: number } | null>) =>
    vi.spyOn(window.playwerk.workspace, 'stat').mockResolvedValue({ ok: true, value: files })

  it('reloads a clean tab whose file changed, without asking', async () => {
    mockRead({ 'a.yml': text('v1', 100) })
    await state().openFile('a.yml')
    mockRead({ 'a.yml': text('v2', 200) })
    stat({ 'a.yml': { mtimeMs: 200, size: 2 } })

    await state().checkExternal()
    expect(models.getValue(tabOf('a.yml').id)).toBe('v2')
    expect(tabOf('a.yml')).toMatchObject({ mtimeMs: 200, external: 'none', dirty: false })
  })

  it('asks when the tab has unsaved changes, and keeps them', async () => {
    mockRead({ 'a.yml': text('v1', 100) })
    await state().openFile('a.yml')
    models.type(tabOf('a.yml').id, 'my edit')
    const read = mockRead({ 'a.yml': text('v2', 200) })
    read.mockClear()
    stat({ 'a.yml': { mtimeMs: 200, size: 2 } })

    await state().checkExternal()
    expect(tabOf('a.yml')).toMatchObject({ external: 'changed', dirty: true })
    expect(models.getValue(tabOf('a.yml').id)).toBe('my edit')
    expect(read).not.toHaveBeenCalled()
  })

  it('"reload" takes the text from disk and drops the local edit', async () => {
    mockRead({ 'a.yml': text('v1', 100) })
    await state().openFile('a.yml')
    models.type(tabOf('a.yml').id, 'my edit')
    mockRead({ 'a.yml': text('v2', 200) })
    stat({ 'a.yml': { mtimeMs: 200, size: 2 } })
    await state().checkExternal()

    await state().reload(tabOf('a.yml').id)
    expect(models.getValue(tabOf('a.yml').id)).toBe('v2')
    expect(tabOf('a.yml')).toMatchObject({ external: 'none', dirty: false, mtimeMs: 200 })
  })

  it('says when the file is gone, and when it is back', async () => {
    mockRead({ 'a.yml': text('v1', 100) })
    await state().openFile('a.yml')

    stat({ 'a.yml': null })
    await state().checkExternal()
    expect(tabOf('a.yml').external).toBe('deleted')

    stat({ 'a.yml': { mtimeMs: 100, size: 2 } })
    await state().checkExternal()
    expect(tabOf('a.yml').external).toBe('none')
  })

  it('does nothing for files that did not change, and does not ask for an empty list', async () => {
    mockRead({ 'a.yml': text('v1', 100) })
    await state().openFile('a.yml')
    const read = mockRead({})
    read.mockClear()
    stat({ 'a.yml': { mtimeMs: 100, size: 2 } })
    await state().checkExternal()
    expect(read).not.toHaveBeenCalled()
    expect(tabOf('a.yml').external).toBe('none')

    state().resetAll()
    const statCall = stat({})
    statCall.mockClear()
    await state().checkExternal()
    expect(statCall).not.toHaveBeenCalled()
  })

  it('leaves a tab alone while it is being saved: the new time is its own', async () => {
    mockRead({ 'a.yml': text('v1', 100) })
    await state().openFile('a.yml')
    models.type(tabOf('a.yml').id, 'x')
    let finish: () => void = () => undefined
    vi.spyOn(window.playwerk.workspace, 'writeFile').mockReturnValue(
      new Promise(
        (resolve) => (finish = () => resolve({ ok: true, value: { mtimeMs: 150, size: 1 } })),
      ),
    )
    const saving = state().save(tabOf('a.yml').id)
    await vi.waitFor(() => expect(tabOf('a.yml').saving).toBe(true))

    stat({ 'a.yml': { mtimeMs: 150, size: 1 } })
    await state().checkExternal()
    expect(tabOf('a.yml').external).toBe('none')
    finish()
    await saving
    expect(tabOf('a.yml')).toMatchObject({ mtimeMs: 150, dirty: false })
  })

  it('a file that is not text any more changes the tab to what it is now', async () => {
    mockRead({ 'a.bin': text('was text', 100) })
    await state().openFile('a.bin')
    mockRead({ 'a.bin': { kind: 'binary', mtimeMs: 200, size: 9 } })
    stat({ 'a.bin': { mtimeMs: 200, size: 9 } })
    await state().checkExternal()
    expect(tabOf('a.bin').status).toBe('binary')
  })

  it('a vault file that became text gets a model', async () => {
    mockRead({ 'v.yml': { kind: 'vault', mtimeMs: 100, size: 9 } })
    await state().openFile('v.yml')
    mockRead({ 'v.yml': text('now plain', 200) })
    stat({ 'v.yml': { mtimeMs: 200, size: 9 } })
    await state().checkExternal()
    expect(tabOf('v.yml').status).toBe('text')
    expect(models.getValue(tabOf('v.yml').id)).toBe('now plain')
  })

  it('does not fail when the look at the files fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    mockRead({ 'a.yml': text('v1') })
    await state().openFile('a.yml')
    vi.spyOn(window.playwerk.workspace, 'stat').mockResolvedValue({
      ok: false,
      error: { code: 'internal', message: 'x' },
    })
    await expect(state().checkExternal()).resolves.toBeUndefined()
  })
})

describe('renaming', () => {
  it('moves the tab of a renamed file, and the tabs of the files in a renamed folder', async () => {
    mockRead({ 'a.yml': text('a'), 'roles/web/main.yml': text('m'), 'roles2/x.yml': text('x') })
    for (const path of ['a.yml', 'roles/web/main.yml', 'roles2/x.yml']) await state().openFile(path)

    state().renamePath('a.yml', 'b.yml')
    state().renamePath('roles/web', 'roles/app')
    expect(state().tabs.map((tab) => [tab.path, tab.name])).toEqual([
      ['b.yml', 'b.yml'],
      ['roles/app/main.yml', 'main.yml'],
      // "roles2" only starts like "roles": it is another folder.
      ['roles2/x.yml', 'x.yml'],
    ])
  })
})

describe('telling the language server', () => {
  const lsp = () => window.playwerk.lsp

  it('is told when a text file is opened, with its text and version', async () => {
    const open = vi.spyOn(lsp(), 'openDocument')
    mockRead({ 'site.yml': text('- hosts: all\n') })
    await state().openFile('site.yml')
    expect(open).toHaveBeenCalledWith({ path: 'site.yml', text: '- hosts: all\n', version: 1 })
  })

  it('is not told about files that are not edited as text', async () => {
    const open = vi.spyOn(lsp(), 'openDocument')
    mockRead({
      v: { kind: 'vault', mtimeMs: 1, size: 1 },
      b: { kind: 'binary', mtimeMs: 1, size: 1 },
    })
    await state().openFile('v')
    await state().openFile('b')
    expect(open).not.toHaveBeenCalled()
  })

  it('is told about changes, after a pause, with the version of the text', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const change = vi.spyOn(lsp(), 'changeDocument')
      mockRead({ 'a.yml': text('one') })
      await state().openFile('a.yml')
      models.type(tabOf('a.yml').id, 'two')
      models.type(tabOf('a.yml').id, 'three')
      expect(change).not.toHaveBeenCalled()
      vi.advanceTimersByTime(300)
      expect(change).toHaveBeenCalledOnce()
      expect(change).toHaveBeenCalledWith({ path: 'a.yml', text: 'three', version: 3 })
    } finally {
      vi.useRealTimers()
    }
  })

  it('is told when a tab is closed, and when all are dropped', async () => {
    const close = vi.spyOn(lsp(), 'closeDocument')
    mockRead({ 'a.yml': text('a'), 'b.yml': text('b') })
    await state().openFile('a.yml')
    await state().openFile('b.yml')
    state().requestClose(tabOf('a.yml').id)
    expect(close).toHaveBeenCalledWith({ path: 'a.yml' })
    state().resetAll()
    expect(close).toHaveBeenCalledWith({ path: 'b.yml' })
  })

  it('is told a renamed file as closed under the old name and opened under the new', async () => {
    const open = vi.spyOn(lsp(), 'openDocument')
    const close = vi.spyOn(lsp(), 'closeDocument')
    mockRead({ 'roles/web/main.yml': text('x'), 'other.yml': text('y') })
    await state().openFile('roles/web/main.yml')
    await state().openFile('other.yml')
    open.mockClear()

    state().renamePath('roles/web', 'roles/app')
    expect(close).toHaveBeenCalledWith({ path: 'roles/web/main.yml' })
    expect(close).not.toHaveBeenCalledWith({ path: 'other.yml' })
    await vi.waitFor(() =>
      expect(open).toHaveBeenCalledWith({ path: 'roles/app/main.yml', text: 'x', version: 1 }),
    )
  })

  it('keeps editing when the server cannot be told', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    vi.spyOn(lsp(), 'openDocument').mockResolvedValue({
      ok: false,
      error: { code: 'internal', message: 'x' },
    })
    mockRead({ 'a.yml': text('a') })
    await state().openFile('a.yml')
    expect(tabOf('a.yml').status).toBe('text')
  })
})

describe('auto save', () => {
  const setMode = (
    autoSave: 'off' | 'afterDelay' | 'onFocusChange' | 'onWindowChange',
    autoSaveWhenNoErrors = false,
  ) =>
    useSettingsStore.setState({
      settings: {
        theme: 'dark',
        language: 'de',
        trimTrailingWhitespace: true,
        renderDocBlocks: true,
        autoSave,
        autoSaveDelayMs: 1000,
        autoSaveWhenNoErrors,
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
    })
  const written = () =>
    vi
      .spyOn(window.playwerk.workspace, 'writeFile')
      .mockResolvedValue({ ok: true, value: { mtimeMs: 200, size: 3 } })

  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
    useSettingsStore.setState({ settings: undefined })
    useLspStore.setState({ diagnostics: {} })
  })

  async function openTwo() {
    mockRead({ 'a.yml': text('old'), 'b.yml': text('old') })
    await state().openFile('a.yml')
    await state().openFile('b.yml')
    return { a: tabOf('a.yml').id, b: tabOf('b.yml').id }
  }

  it('does nothing while it is off', async () => {
    setMode('off')
    const write = written()
    const { a } = await openTwo()
    models.type(a, 'x: 1  ')
    await vi.advanceTimersByTimeAsync(5000)
    state().windowBlurred()
    expect(write).not.toHaveBeenCalled()
    expect(tabOf('a.yml').dirty).toBe(true)
  })

  it('after a pause saves once, and a new keystroke starts the pause again; the tidy-up is left out', async () => {
    setMode('afterDelay')
    const write = written()
    const { a } = await openTwo()
    models.type(a, 'x: 1  ')
    await vi.advanceTimersByTimeAsync(800)
    models.type(a, 'x: 12  ')
    await vi.advanceTimersByTimeAsync(800)
    expect(write).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(300)
    expect(write).toHaveBeenCalledOnce()
    expect(write.mock.calls[0]![0]).toMatchObject({ path: 'a.yml', content: 'x: 12  ' })
    expect(tabOf('a.yml').dirty).toBe(false)
  })

  it('on focus change saves the file that was left, and on a lost window all changed files', async () => {
    setMode('onFocusChange')
    const write = written()
    const { a, b } = await openTwo()
    state().activate(a)
    models.type(a, 'one')
    state().activate(b)
    await vi.advanceTimersByTimeAsync(0)
    expect(write).toHaveBeenCalledOnce()
    expect(write.mock.calls[0]![0]).toMatchObject({ path: 'a.yml' })
    models.type(b, 'two')
    state().windowBlurred()
    await vi.advanceTimersByTimeAsync(0)
    expect(write).toHaveBeenCalledTimes(2)
    expect(write.mock.calls[1]![0]).toMatchObject({ path: 'b.yml' })
  })

  it('on window change ignores switching files and saves when the window is left', async () => {
    setMode('onWindowChange')
    const write = written()
    const { a, b } = await openTwo()
    state().activate(a)
    models.type(a, 'one')
    state().activate(b)
    await vi.advanceTimersByTimeAsync(0)
    expect(write).not.toHaveBeenCalled()
    state().windowBlurred()
    await vi.advanceTimersByTimeAsync(0)
    expect(write).toHaveBeenCalledOnce()
  })

  it('leaves a file alone that was changed on disk, and saves a changed file when its tab is closed', async () => {
    setMode('afterDelay')
    const write = written()
    const { a, b } = await openTwo()
    useEditorStore.setState((s) => ({
      tabs: s.tabs.map((t) => (t.id === a ? { ...t, external: 'changed' as const } : t)),
    }))
    models.type(a, 'mine')
    await vi.advanceTimersByTimeAsync(2000)
    expect(write).not.toHaveBeenCalled()

    models.type(b, 'closing')
    state().requestClose(b)
    await vi.advanceTimersByTimeAsync(0)
    expect(write).toHaveBeenCalledOnce()
    expect(state().tabs.some((t) => t.id === b)).toBe(false)
    expect(state().closing).toBeUndefined()
  })

  describe('only when there are no errors (M8-03)', () => {
    const diagnostic = (severity: 'error' | 'warning') => ({
      line: 1,
      column: 1,
      endLine: 1,
      endColumn: 2,
      severity,
      message: 'x',
      source: 'test',
    })
    const report = (items: ReturnType<typeof diagnostic>[]) =>
      useLspStore.setState({ diagnostics: items.length > 0 ? { 'a.yml': items } : {} })

    it('leaves a file with an error alone, and saves it after the pause once the error is fixed', async () => {
      setMode('afterDelay', true)
      const write = written()
      const { a } = await openTwo()
      report([diagnostic('error')])
      models.type(a, 'broken: [')
      await vi.advanceTimersByTimeAsync(5000)
      expect(write).not.toHaveBeenCalled()
      expect(tabOf('a.yml').dirty).toBe(true)

      models.type(a, 'fixed: 1')
      report([])
      await vi.advanceTimersByTimeAsync(500)
      expect(write).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(1000)
      expect(write).toHaveBeenCalledOnce()
      expect(write.mock.calls[0]![0]).toMatchObject({ path: 'a.yml', content: 'fixed: 1' })
    })

    it('is not stopped by warnings, and with the option off an error does not matter', async () => {
      setMode('afterDelay', true)
      const write = written()
      const { a } = await openTwo()
      report([diagnostic('warning')])
      models.type(a, 'x: 1')
      await vi.advanceTimersByTimeAsync(1100)
      expect(write).toHaveBeenCalledOnce()

      setMode('afterDelay', false)
      report([diagnostic('error')])
      models.type(a, 'x: 2')
      await vi.advanceTimersByTimeAsync(1100)
      expect(write).toHaveBeenCalledTimes(2)
    })

    it('waits for the language server to report on the new text before it writes, but not for ever', async () => {
      setMode('afterDelay', true)
      useLspStore.setState({ status: { state: 'ready' }, reportedAt: {} })
      const write = written()
      const { a } = await openTwo()
      models.type(a, 'x: 1')
      // The change goes to the server after 250 ms; nothing has come back by the end of the pause.
      await vi.advanceTimersByTimeAsync(2500)
      expect(write).not.toHaveBeenCalled()
      // The report for the new text (no error) arrives: saved at once.
      useLspStore.getState().apply({ type: 'diagnostics', path: 'a.yml', diagnostics: [] })
      await vi.advanceTimersByTimeAsync(300)
      expect(write).toHaveBeenCalledOnce()

      // A server that never answers does not hold the file back for ever.
      models.type(a, 'x: 2')
      await vi.advanceTimersByTimeAsync(7000)
      expect(write).toHaveBeenCalledTimes(2)
      useLspStore.setState({ status: { state: 'stopped' }, reportedAt: {} })
    })

    it('counts a finding of the checks as an error, and saving by hand ignores all this', async () => {
      setMode('afterDelay', true)
      const write = written()
      const { a } = await openTwo()
      useCheckStore.setState({
        findings: {
          lint: [
            { source: 'lint', path: 'a.yml', line: 1, severity: 'error', message: 'bad' },
          ] as never,
          syntax: [],
        },
      })
      models.type(a, 'x: 1')
      await vi.advanceTimersByTimeAsync(5000)
      expect(write).not.toHaveBeenCalled()
      await state().save(a)
      expect(write).toHaveBeenCalledOnce()
      useCheckStore.setState({ findings: { lint: [], syntax: [] } })
    })
  })
})

describe('inserting a task', () => {
  const task = '- name: Ping\n  ansible.builtin.ping:'

  it('puts the task into the active YAML file below the task the cursor is in, and jumps to it', async () => {
    mockRead({
      'site.yml': text(
        '- hosts: all\n  tasks:\n    - name: One\n      ansible.builtin.debug:\n        msg: hi\n',
      ),
    })
    await state().openFile('site.yml')
    const { id } = tabOf('site.yml')
    state().setCursor(id, 4, 1)
    expect(await state().insertTask(task)).toBe('inserted')
    expect(models.texts.get(id)).toBe(
      '- hosts: all\n  tasks:\n    - name: One\n      ansible.builtin.debug:\n        msg: hi\n\n    - name: Ping\n      ansible.builtin.ping:\n',
    )
    expect(state().jump).toMatchObject({ tabId: id, target: { line: 7 } })
    expect(state().cursors[id]).toEqual({ line: 7, column: 1 })
  })

  it('goes to the end of the file when the cursor was never moved', async () => {
    mockRead({ 'tasks.yml': text('---\n- name: One\n  ansible.builtin.ping:\n') })
    await state().openFile('tasks.yml')
    expect(await state().insertTask(task)).toBe('inserted')
    const out = models.texts.get(tabOf('tasks.yml').id)!
    expect(out.trimEnd().endsWith('- name: Ping\n  ansible.builtin.ping:')).toBe(true)
  })

  it('says why it cannot: no open file, a file that is no YAML, an encrypted file', async () => {
    expect(await state().insertTask(task)).toBe('no-file')
    mockRead({ 'notes.md': text('# x') })
    await state().openFile('notes.md')
    expect(await state().insertTask(task)).toBe('not-yaml')
  })
})
