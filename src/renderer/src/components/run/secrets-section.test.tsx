import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { SecretFinding } from '@shared/secrets/scan'
import { useEditorStore } from '@renderer/stores/editor-store'
import { useNavigationStore } from '@renderer/stores/navigation-store'
import { useProjectStore } from '@renderer/stores/project-store'
import { useSecretsStore } from '@renderer/stores/secrets-store'
import { useVaultStore } from '@renderer/stores/vault-store'
import { RunView } from '@renderer/views/run-view'

const finding: SecretFinding = {
  rule: 'ansible-secret-variable',
  severity: 'error',
  path: 'group_vars/all.yml',
  line: 2,
  column: 14,
  message: 'x',
  preview: 'hunt********',
  variable: 'db_password',
}
const key: SecretFinding = {
  ...finding,
  rule: 'private-key',
  line: 1,
  path: 'deploy.key',
  variable: undefined as never,
  preview: '-----BEGIN ****',
}

const ok = (findings: SecretFinding[], extra = {}) => ({
  ok: true as const,
  value: {
    status: 'ok' as const,
    findings,
    excepted: 0,
    problems: [],
    incomplete: false,
    ...extra,
  },
})

async function show() {
  render(<RunView />)
  await userEvent.click(screen.getByTestId('run-tab-check'))
}

beforeEach(() => {
  useSecretsStore.getState().reset()
  useProjectStore.setState({ project: { path: '/p', name: 'p' } as never })
})

describe('SecretsSection', () => {
  it('lists the findings with place and masked preview, never the secret', async () => {
    vi.spyOn(window.playwerk.check, 'secrets').mockResolvedValue(ok([finding, key]))
    await show()
    await userEvent.click(screen.getByTestId('secrets-run'))
    expect((await screen.findByTestId('secrets-summary')).textContent).toBe('2 Befunde')
    const rows = screen.getAllByTestId('secret')
    expect(rows.map((row) => row.getAttribute('data-rule'))).toEqual([
      'ansible-secret-variable',
      'private-key',
    ])
    expect(rows[0]!.textContent).toContain('group_vars/all.yml:2')
    expect(rows[0]!.textContent).toContain('hunt********')
    // Only a variable can be encrypted in place.
    expect(rows[0]!.querySelector('[data-testid="secret-encrypt"]')).toBeTruthy()
    expect(rows[1]!.querySelector('[data-testid="secret-encrypt"]')).toBeNull()
  })

  it('says when nothing was found, and how many findings an exception covers', async () => {
    vi.spyOn(window.playwerk.check, 'secrets').mockResolvedValue(ok([], { excepted: 3 }))
    await show()
    await userEvent.click(screen.getByTestId('secrets-run'))
    expect(await screen.findByTestId('secrets-clean')).toBeTruthy()
    expect(screen.getByTestId('secrets-excepted').textContent).toContain('3')
  })

  it('shows a broken line of the exceptions file', async () => {
    vi.spyOn(window.playwerk.check, 'secrets').mockResolvedValue(
      ok([], { problems: [{ line: 2, message: 'Expected: path, rule and a reason.' }] }),
    )
    await show()
    await userEvent.click(screen.getByTestId('secrets-run'))
    expect((await screen.findByTestId('secrets-problem')).textContent).toMatch(/Zeile 2/)
  })

  it('opens the file at the secret when the finding is clicked', async () => {
    vi.spyOn(window.playwerk.check, 'secrets').mockResolvedValue(ok([finding]))
    const open = vi.spyOn(useEditorStore.getState(), 'openFile').mockResolvedValue()
    await show()
    await userEvent.click(screen.getByTestId('secrets-run'))
    await userEvent.click(await screen.findByTestId('secret-open'))
    expect(useNavigationStore.getState().section).toBe('editor')
    expect(open).toHaveBeenCalledWith('group_vars/all.yml', { line: 2, column: 14 })
  })

  it('encrypts a variable and scans the file again', async () => {
    const scan = vi.spyOn(window.playwerk.check, 'secrets').mockResolvedValue(ok([finding]))
    const encrypt = vi.spyOn(window.playwerk.check, 'encryptSecret').mockResolvedValue({
      ok: true,
      value: { status: 'ok', variable: 'db_password', vaultId: 'default' },
    })
    await show()
    await userEvent.click(screen.getByTestId('secrets-run'))
    scan.mockResolvedValue(ok([]))
    await userEvent.click(await screen.findByTestId('secret-encrypt'))
    expect(encrypt).toHaveBeenCalledWith({ path: 'group_vars/all.yml', line: 2 })
    await vi.waitFor(() => expect(screen.queryByTestId('secret')).toBeNull())
    expect(scan).toHaveBeenLastCalledWith({ path: 'group_vars/all.yml' })
  })

  it('asks for the vault when it is locked, and says so', async () => {
    vi.spyOn(window.playwerk.check, 'secrets').mockResolvedValue(ok([finding]))
    vi.spyOn(window.playwerk.check, 'encryptSecret').mockResolvedValue({
      ok: true,
      value: { status: 'locked', id: 'dev' },
    })
    await show()
    await userEvent.click(screen.getByTestId('secrets-run'))
    await userEvent.click(await screen.findByTestId('secret-encrypt'))
    expect(useVaultStore.getState().unlocking).toBe('dev')
    expect((await screen.findByTestId('secret-action-note')).textContent).toMatch(/Vault/)
  })

  it('adds an exception only with a reason, and then scans again', async () => {
    const scan = vi.spyOn(window.playwerk.check, 'secrets').mockResolvedValue(ok([finding]))
    const ignore = vi
      .spyOn(window.playwerk.check, 'ignoreSecret')
      .mockResolvedValue({ ok: true, value: undefined })
    await show()
    await userEvent.click(screen.getByTestId('secrets-run'))
    await userEvent.click(await screen.findByTestId('secret-ignore'))
    const save = screen.getByTestId('secret-ignore-save') as HTMLButtonElement
    expect(save.disabled).toBe(true)
    await userEvent.type(screen.getByTestId('secret-reason'), 'demo data')
    scan.mockResolvedValue(ok([], { excepted: 1 }))
    await userEvent.click(save)
    expect(ignore).toHaveBeenCalledWith({
      path: 'group_vars/all.yml',
      rule: 'ansible-secret-variable',
      reason: 'demo data',
    })
    expect(await screen.findByTestId('secrets-clean')).toBeTruthy()
  })

  it('looks at a saved file again, but only once the project has been scanned', async () => {
    const scan = vi.spyOn(window.playwerk.check, 'secrets').mockResolvedValue(ok([finding]))
    await useSecretsStore.getState().scanFile('group_vars/all.yml')
    expect(scan).not.toHaveBeenCalled()
    await show()
    await userEvent.click(screen.getByTestId('secrets-run'))
    await screen.findByTestId('secret')
    scan.mockResolvedValue(ok([]))
    await useSecretsStore.getState().scanFile('group_vars/all.yml')
    expect(useSecretsStore.getState().findings).toEqual([])
  })
})
