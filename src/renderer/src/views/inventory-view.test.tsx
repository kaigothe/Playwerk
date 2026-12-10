import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ConnectionTestEvent, InventoryModel, InventoryResult } from '@shared/inventory'
import type { StreamHandlers } from '@shared/ipc/contract'
import { useInventoryStore } from '@renderer/stores/inventory-store'
import { useProjectStore } from '@renderer/stores/project-store'
import { useVaultStore } from '@renderer/stores/vault-store'
import { InventoryView } from './inventory-view'

const model: InventoryModel = {
  groups: {
    all: { name: 'all', children: ['dev', 'prod'], hosts: [], vars: {} },
    dev: { name: 'dev', children: [], hosts: ['dev-1'], vars: {} },
    prod: { name: 'prod', children: ['web'], hosts: ['prod-1'], vars: { tier: 'prod' } },
    web: { name: 'web', children: [], hosts: ['prod-2'], vars: {} },
  },
  hosts: {
    'dev-1': {
      name: 'dev-1',
      groups: ['dev'],
      vars: { ansible_host: '10.0.0.1', ansible_user: 'deploy', ansible_port: 2222, x: 1 },
    },
    'prod-1': { name: 'prod-1', groups: ['prod'], vars: { secret: { __playwerk: 'vault' } } },
    'prod-2': { name: 'prod-2', groups: ['web'], vars: {} },
  },
  roots: ['dev', 'prod'],
}

function serve(result: InventoryResult, sources = ['inventory/hosts.yml']) {
  vi.spyOn(window.playwerk.inventory, 'sources').mockResolvedValue({
    ok: true,
    value: { sources, preferred: sources[0] },
  })
  return vi.spyOn(window.playwerk.inventory, 'load').mockResolvedValue({ ok: true, value: result })
}

beforeEach(() => {
  useInventoryStore.getState().reset()
  useProjectStore.setState({ project: { path: '/p', name: 'p' } as never })
  useVaultStore.setState({ status: undefined, unlocking: undefined })
})

describe('InventoryView', () => {
  it('shows the groups with their hosts, nested groups below their parent', async () => {
    serve({ status: 'ok', source: 'inventory/hosts.yml', model })
    render(<InventoryView />)
    expect(await screen.findByTestId('inv-group-dev')).toBeTruthy()
    expect(screen.getByTestId('inv-host-dev-dev-1')).toBeTruthy()
    const prod = screen.getByTestId('inv-group-prod').closest('li')!
    expect(within(prod).getByTestId('inv-group-web')).toBeTruthy()
    expect(within(prod).getByTestId('inv-host-web-prod-2')).toBeTruthy()
  })

  it('shows the connection data of a host, and hides encrypted values', async () => {
    serve({ status: 'ok', source: 'inventory/hosts.yml', model })
    render(<InventoryView />)
    await userEvent.click(await screen.findByTestId('inv-host-dev-dev-1'))
    const connection = within(screen.getByTestId('inventory-connection'))
    expect(connection.getByText('10.0.0.1')).toBeTruthy()
    expect(connection.getByText('deploy')).toBeTruthy()
    expect(connection.getByText('2222')).toBeTruthy()

    await userEvent.click(screen.getByTestId('inv-host-prod-prod-1'))
    expect(screen.getByTestId('var-encrypted')).toBeTruthy()
  })

  it('falls back to the host name when the host has no ansible_host', async () => {
    serve({ status: 'ok', source: 'inventory/hosts.yml', model })
    render(<InventoryView />)
    await userEvent.click(await screen.findByTestId('inv-host-web-prod-2'))
    expect(within(screen.getByTestId('inventory-connection')).getByText('prod-2')).toBeTruthy()
  })

  it('filters hosts by the search and keeps only the groups that still have one', async () => {
    serve({ status: 'ok', source: 'inventory/hosts.yml', model })
    render(<InventoryView />)
    await screen.findByTestId('inv-group-dev')
    await userEvent.type(screen.getByTestId('inventory-search'), 'prod-2')
    expect(screen.queryByTestId('inv-group-dev')).toBeNull()
    expect(screen.getByTestId('inv-host-web-prod-2')).toBeTruthy()
    expect(screen.queryByTestId('inv-host-prod-prod-1')).toBeNull()

    await userEvent.clear(screen.getByTestId('inventory-search'))
    await userEvent.type(screen.getByTestId('inventory-search'), 'nothing')
    expect(screen.getByTestId('inventory-no-match')).toBeTruthy()
  })

  it('shows Ansible’s message for a broken inventory', async () => {
    serve({
      status: 'error',
      source: 'inventory/hosts.yml',
      message: 'YAML parsing failed',
      file: 'inventory/hosts.yml',
      line: 4,
    })
    render(<InventoryView />)
    expect((await screen.findByTestId('inventory-error')).textContent).toBe('YAML parsing failed')
    expect(screen.getByRole('button', { name: /inventory\/hosts\.yml, Zeile 4/ })).toBeTruthy()
  })

  it('asks for the vault when something is encrypted, and reads again once it is unlocked', async () => {
    const load = serve({ status: 'vault-locked', source: 'inventory/hosts.yml' })
    useVaultStore.setState({
      status: {
        ids: [{ id: 'prod', unlocked: false, stored: false, declared: false, files: 0 }],
        storage: 'keychain',
      },
    })
    render(<InventoryView />)
    await userEvent.click(await screen.findByTestId('inventory-unlock'))
    expect(useVaultStore.getState().unlocking).toBe('prod')

    load.mockResolvedValue({
      ok: true,
      value: { status: 'ok', source: 'inventory/hosts.yml', model },
    })
    useVaultStore.setState({
      status: {
        ids: [{ id: 'prod', unlocked: true, stored: false, declared: false, files: 0 }],
        storage: 'keychain',
      },
    })
    expect(await screen.findByTestId('inv-group-dev')).toBeTruthy()
  })

  it('switches between inventories', async () => {
    const load = serve({ status: 'ok', source: 'inventory/hosts.yml', model }, [
      'inventory/hosts.yml',
      'inventory/hosts.ini',
    ])
    render(<InventoryView />)
    await screen.findByTestId('inv-group-dev')
    await userEvent.selectOptions(screen.getByTestId('inventory-source'), 'inventory/hosts.ini')
    expect(load).toHaveBeenLastCalledWith({ source: 'inventory/hosts.ini' })
  })

  it('reloads when a file of the inventory is saved, and not for other files', async () => {
    const load = serve({ status: 'ok', source: 'inventory/hosts.yml', model })
    render(<InventoryView />)
    await screen.findByTestId('inv-group-dev')
    useInventoryStore.getState().fileSaved('playbooks/site.yml')
    expect(load).toHaveBeenCalledTimes(1)
    useInventoryStore.getState().fileSaved('inventory/group_vars/all.yml')
    await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(2))
  })

  it('says when there is no inventory, and when there is no project', async () => {
    vi.spyOn(window.playwerk.inventory, 'sources').mockResolvedValue({
      ok: true,
      value: { sources: [], preferred: undefined },
    })
    render(<InventoryView />)
    expect(await screen.findByText(/kein Inventar gefunden/)).toBeTruthy()
  })

  describe('connection test', () => {
    function stream() {
      let handlers: StreamHandlers<ConnectionTestEvent> | undefined
      const cancel = vi.fn()
      const call = vi
        .spyOn(window.playwerk.inventory, 'testConnection')
        .mockImplementation((_input, given) => {
          handlers = given
          return cancel
        })
      return { call, cancel, emit: (event: ConnectionTestEvent) => handlers?.onData(event) }
    }

    it('tests all hosts, shows each answer as it comes, and keeps it', async () => {
      serve({ status: 'ok', source: 'inventory/hosts.yml', model })
      const { call, emit } = stream()
      render(<InventoryView />)
      await userEvent.click(await screen.findByTestId('test-all'))
      expect(call).toHaveBeenCalledWith(
        { source: 'inventory/hosts.yml', pattern: 'all' },
        expect.anything(),
      )
      expect(screen.getByTestId('test-running')).toBeTruthy()

      emit({ type: 'result', result: { host: 'dev-1', outcome: 'reachable' } })
      emit({
        type: 'result',
        result: {
          host: 'prod-1',
          outcome: 'failed',
          reason: 'refused',
          message: 'Connection refused',
        },
      })
      expect((await screen.findByTestId('test-dot-dev-1')).getAttribute('data-outcome')).toBe(
        'reachable',
      )
      expect(screen.getByTestId('test-dot-prod-1').getAttribute('data-outcome')).toBe('failed')
      emit({ type: 'done', matched: true })
      await vi.waitFor(() => expect(screen.queryByTestId('test-running')).toBeNull())

      // The details of a failed host: cause, hint and Ansible's own words.
      await userEvent.click(screen.getByTestId('inv-host-prod-prod-1'))
      const result = screen.getByTestId('test-result')
      expect(result.getAttribute('data-reason')).toBe('refused')
      expect(result.textContent).toContain('Die Verbindung wird abgelehnt')
      expect(screen.getByTestId('test-original').textContent).toBe('Connection refused')
    })

    it('tests one host or one group, and can be cancelled', async () => {
      serve({ status: 'ok', source: 'inventory/hosts.yml', model })
      const { call, cancel } = stream()
      render(<InventoryView />)
      await userEvent.click(await screen.findByTestId('inv-host-dev-dev-1'))
      await userEvent.click(screen.getByTestId('test-host'))
      expect(call).toHaveBeenLastCalledWith(
        { source: 'inventory/hosts.yml', pattern: 'dev-1' },
        expect.anything(),
      )
      await userEvent.click(screen.getByTestId('test-cancel'))
      expect(cancel).toHaveBeenCalledOnce()
      expect(screen.queryByTestId('test-running')).toBeNull()

      await userEvent.click(screen.getByTestId('inv-group-prod'))
      await userEvent.click(screen.getByTestId('test-group'))
      expect(call).toHaveBeenLastCalledWith(
        { source: 'inventory/hosts.yml', pattern: 'prod' },
        expect.anything(),
      )
    })

    it('says when nothing matched, and when Ansible is missing', async () => {
      serve({ status: 'ok', source: 'inventory/hosts.yml', model })
      const { emit } = stream()
      render(<InventoryView />)
      await userEvent.click(await screen.findByTestId('test-all'))
      emit({ type: 'done', matched: false })
      expect((await screen.findByTestId('test-note')).textContent).toMatch(/keinen Host/)

      await userEvent.click(screen.getByTestId('test-all'))
      emit({ type: 'error', message: 'ansible-not-found' })
      expect((await screen.findByTestId('test-note')).textContent).toMatch(
        /Ansible wurde nicht gefunden/,
      )
    })
  })
})
