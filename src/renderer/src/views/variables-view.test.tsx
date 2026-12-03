import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { InventoryModel } from '@shared/inventory'
import type { HostResolution } from '@shared/project-model/precedence'
import type { VarDefinition } from '@shared/project-model/types'
import { useEditorStore } from '@renderer/stores/editor-store'
import { useInventoryStore } from '@renderer/stores/inventory-store'
import { useNavigationStore } from '@renderer/stores/navigation-store'
import { useProjectStore } from '@renderer/stores/project-store'
import { useVariablesStore } from '@renderer/stores/variables-store'
import { VariablesView } from './variables-view'

const model: InventoryModel = {
  groups: { all: { name: 'all', children: [], hosts: [], vars: {} } },
  hosts: {
    'web-1': { name: 'web-1', groups: [], vars: {} },
    'web-2': { name: 'web-2', groups: [], vars: {} },
  },
  roots: [],
}

const def = (over: Partial<VarDefinition>): VarDefinition => ({
  name: 'port',
  value: '80',
  isExpression: false,
  path: 'inventory/group_vars/all.yml',
  line: 2,
  source: 'inventory-dir-group-all',
  scope: { kind: 'all' },
  certainty: 'static',
  ...over,
})

const winner = def({
  value: '443',
  path: 'inventory/host_vars/web-1.yml',
  line: 1,
  source: 'inventory-dir-host',
  scope: { kind: 'host', name: 'web-1' },
})
const resolution: HostResolution = {
  host: 'web-1',
  groups: ['all', 'web'],
  encryptedFiles: [],
  variables: [
    {
      name: 'port',
      winner,
      overridden: [def({})],
      reasons: [
        'Inventory host_vars/* (level 9, a:1) beats Inventory group_vars/all (level 4, b:2).',
      ],
      uncertain: false,
      dependsOn: [],
    },
    {
      name: 'secret',
      winner: def({ name: 'secret', value: '', certainty: 'encrypted' }),
      overridden: [],
      reasons: [],
      uncertain: false,
      dependsOn: [],
    },
    {
      name: 'url',
      winner: def({ name: 'url', value: '"http://{{ host }}"', isExpression: true }),
      overridden: [],
      reasons: [],
      uncertain: true,
      dependsOn: ['host'],
    },
  ],
}

beforeEach(() => {
  useVariablesStore.setState({
    host: undefined,
    result: undefined,
    forProject: undefined,
    search: '',
    onlyOverridden: false,
    onlyUncertain: false,
    selected: undefined,
  })
  useInventoryStore.getState().reset()
  useProjectStore.setState({ project: { path: '/p', name: 'p' } as never })
  vi.spyOn(window.playwerk.inventory, 'sources').mockResolvedValue({
    ok: true,
    value: { sources: ['inventory/hosts.yml'], preferred: 'inventory/hosts.yml' },
  })
  vi.spyOn(window.playwerk.inventory, 'load').mockResolvedValue({
    ok: true,
    value: { status: 'ok', source: 'inventory/hosts.yml', model },
  })
})

const serve = (result: Awaited<ReturnType<typeof window.playwerk.model.host>>) =>
  vi.spyOn(window.playwerk.model, 'host').mockResolvedValue(result)

describe('VariablesView', () => {
  it('asks for the first host, and lists the variables with winner, source and how many it covers', async () => {
    const host = serve({ ok: true, value: { status: 'ok', resolution } })
    render(<VariablesView />)
    expect(await screen.findByTestId('variable-port')).toBeTruthy()
    expect(host).toHaveBeenCalledWith({ host: 'web-1' })
    const row = screen.getByTestId('variable-port')
    expect(within(row).getByTestId('variable-value').textContent).toBe('443')
    expect(within(row).getByTestId('variable-source').textContent).toBe(
      'inventory/host_vars/web-1.yml:1',
    )
    expect(within(row).getByTestId('variable-covered').textContent).toBe('1')
    expect(screen.getByTestId('variables-groups').textContent).toContain('all → web')
  })

  it('never shows an encrypted value, and marks an uncertain variable', async () => {
    serve({ ok: true, value: { status: 'ok', resolution } })
    render(<VariablesView />)
    expect((await screen.findByTestId('variable-secret')).textContent).toContain('verschlüsselt')
    expect(
      within(screen.getByTestId('variable-url')).getByTestId('variable-uncertain'),
    ).toBeTruthy()
    expect(
      within(screen.getByTestId('variable-port')).queryByTestId('variable-uncertain'),
    ).toBeNull()
  })

  it('shows all definitions of the chosen variable, winner first, with the reason, and jumps to the line', async () => {
    serve({ ok: true, value: { status: 'ok', resolution } })
    const open = vi.spyOn(useEditorStore.getState(), 'openFile').mockResolvedValue()
    render(<VariablesView />)
    await userEvent.click(await screen.findByTestId('variable-port'))
    const defs = screen.getAllByTestId('definition')
    expect(defs.map((d) => d.getAttribute('data-winner'))).toEqual(['true', 'false'])
    expect(defs[0]!.textContent).toContain('Inventory host_vars/*')
    expect(screen.getByTestId('variable-reasons').textContent).toContain('beats')

    await userEvent.click(within(defs[1]!).getByTestId('variable-jump'))
    expect(useNavigationStore.getState().section).toBe('editor')
    expect(open).toHaveBeenCalledWith('inventory/group_vars/all.yml', { line: 2 })
  })

  it('shows what an expression needs', async () => {
    serve({ ok: true, value: { status: 'ok', resolution } })
    render(<VariablesView />)
    await userEvent.click(await screen.findByTestId('variable-url'))
    expect(screen.getByTestId('variable-depends').textContent).toContain('host')
  })

  it('filters by name, by covered and by uncertain', async () => {
    serve({ ok: true, value: { status: 'ok', resolution } })
    render(<VariablesView />)
    await screen.findByTestId('variable-port')
    await userEvent.type(screen.getByTestId('variables-search'), 'sec')
    expect(screen.queryByTestId('variable-port')).toBeNull()
    expect(screen.getByTestId('variable-secret')).toBeTruthy()
    await userEvent.clear(screen.getByTestId('variables-search'))

    await userEvent.click(screen.getByTestId('variables-only-overridden'))
    expect(screen.getByTestId('variable-port')).toBeTruthy()
    expect(screen.queryByTestId('variable-secret')).toBeNull()
    await userEvent.click(screen.getByTestId('variables-only-overridden'))

    await userEvent.click(screen.getByTestId('variables-only-uncertain'))
    expect(screen.getByTestId('variable-url')).toBeTruthy()
    expect(screen.queryByTestId('variable-port')).toBeNull()
  })

  it('asks again for another host', async () => {
    const host = serve({ ok: true, value: { status: 'ok', resolution } })
    render(<VariablesView />)
    await screen.findByTestId('variable-port')
    await userEvent.selectOptions(screen.getByTestId('variables-host'), 'web-2')
    await vi.waitFor(() => expect(host).toHaveBeenLastCalledWith({ host: 'web-2' }))
  })

  it('asks for the vault when something is encrypted in the inventory', async () => {
    serve({ ok: true, value: { status: 'vault-locked' } })
    render(<VariablesView />)
    expect(await screen.findByTestId('variables-vault-locked')).toBeTruthy()
  })

  it('tells about files that are encrypted as a whole', async () => {
    serve({
      ok: true,
      value: {
        status: 'ok',
        resolution: { ...resolution, encryptedFiles: ['inventory/group_vars/prod/vault.yml'] },
      },
    })
    render(<VariablesView />)
    expect((await screen.findByTestId('variables-encrypted-files')).textContent).toContain(
      'vault.yml',
    )
  })
})
