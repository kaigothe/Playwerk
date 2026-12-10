import { beforeEach, describe, expect, it, vi } from 'vitest'
import { setRuntimeProvider, type EditorRuntime } from '@renderer/editor/runtime'
import type { VaultReadResult, VaultStatus } from '@shared/vault'
import { useEditorStore } from './editor-store'
import { useVaultStore } from './vault-store'

function fakeModels() {
  const texts = new Map<string, string>()
  const models = {
    texts,
    create: (id: string, content: string) => void texts.set(id, content),
    has: (id: string) => texts.has(id),
    getValue: (id: string) => texts.get(id) ?? '',
    replace: (id: string, content: string) => void texts.set(id, content),
    markSaved: () => undefined,
    isDirty: () => false,
    getVersion: () => 1,
    getModel: () => undefined,
    onContentChange: () => () => undefined,
    onDirtyChange: () => () => undefined,
    dispose: (id: string) => void texts.delete(id),
  }
  return models
}

const vaultFile = { kind: 'vault' as const, mtimeMs: 5, size: 10 }
const status = (unlocked: boolean): VaultStatus => ({
  ids: [{ id: 'dev', unlocked, stored: false, declared: false, files: 0 }],
  storage: 'keychain',
})
let models: ReturnType<typeof fakeModels>
let answer: VaultReadResult

beforeEach(() => {
  models = fakeModels()
  setRuntimeProvider(() => Promise.resolve({ monaco: {}, models } as unknown as EditorRuntime))
  useEditorStore.setState({ tabs: [], activeId: undefined, closing: undefined, jump: undefined })
  useVaultStore.setState({ status: undefined, unlocking: undefined, wrongPassword: false })
  answer = { status: 'locked', id: 'dev' }
  vi.spyOn(window.playwerk.workspace, 'readFile').mockResolvedValue({ ok: true, value: vaultFile })
  vi.spyOn(window.playwerk.vault, 'readFile').mockImplementation(() =>
    Promise.resolve({ ok: true, value: answer }),
  )
})

const tab = () => useEditorStore.getState().tabs[0]!

describe('an encrypted file in a tab', () => {
  it('stays locked and asks for the password of its vault', async () => {
    await useEditorStore.getState().openFile('secrets.yml')
    expect(tab()).toMatchObject({ status: 'vault', vaultId: 'dev' })
    expect(models.has(tab().id)).toBe(false)
    expect(useVaultStore.getState().unlocking).toBe('dev')
  })

  it('shows the decrypted text once its vault is unlocked, and does not tell the language server', async () => {
    const opened = vi.spyOn(window.playwerk.lsp, 'openDocument')
    await useEditorStore.getState().openFile('secrets.yml')
    answer = { status: 'ok', id: 'dev', content: 'token: abc\n', mtimeMs: 6, size: 11 }
    useVaultStore.setState({ status: status(true) })
    await vi.waitFor(() => expect(tab().status).toBe('text'))
    expect(models.getValue(tab().id)).toBe('token: abc\n')
    expect(tab()).toMatchObject({ vaultId: 'dev', mtimeMs: 6 })
    expect(opened).not.toHaveBeenCalled()
  })

  it('says so when the password we have does not fit', async () => {
    answer = { status: 'wrong-password', id: 'dev' }
    await useEditorStore.getState().openFile('secrets.yml')
    expect(tab().status).toBe('vault-wrong')
  })

  it('is saved through the vault, never as plain text', async () => {
    answer = { status: 'ok', id: 'dev', content: 'a: 1\n', mtimeMs: 6, size: 5 }
    await useEditorStore.getState().openFile('secrets.yml')
    const encrypted = vi
      .spyOn(window.playwerk.vault, 'writeFile')
      .mockResolvedValue({ ok: true, value: { mtimeMs: 7, size: 90 } })
    const plain = vi.spyOn(window.playwerk.workspace, 'writeFile')
    models.texts.set(tab().id, 'a: 2\n')
    expect(await useEditorStore.getState().save(tab().id)).toBe(true)
    expect(encrypted).toHaveBeenCalledWith({
      path: 'secrets.yml',
      content: 'a: 2\n',
      expectedMtimeMs: 6,
    })
    expect(plain).not.toHaveBeenCalled()
    expect(tab().mtimeMs).toBe(7)
  })

  it('hides the text again when the vault is locked', async () => {
    answer = { status: 'ok', id: 'dev', content: 'a: 1\n', mtimeMs: 6, size: 5 }
    useVaultStore.setState({ status: status(true) })
    await useEditorStore.getState().openFile('secrets.yml')
    answer = { status: 'locked', id: 'dev' }
    useVaultStore.setState({ status: status(false) })
    await vi.waitFor(() => expect(tab().status).toBe('vault'))
    expect(models.has(tab().id)).toBe(false)
  })
})
