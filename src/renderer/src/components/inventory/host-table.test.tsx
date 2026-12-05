import { beforeEach, describe, expect, it } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { InventoryModel } from '@shared/inventory'
import { useInventoryStore } from '@renderer/stores/inventory-store'
import { HostTable } from './host-table'

const model: InventoryModel = {
  groups: {},
  roots: [],
  hosts: {
    web01: {
      name: 'web01',
      groups: ['webserver', 'prod'],
      vars: { ansible_host: '192.168.10.21' },
    },
    db01: { name: 'db01', groups: ['db'], vars: {} },
    nas01: { name: 'nas01', groups: [], vars: { ansible_host: '192.168.10.50' } },
  },
}

describe('HostTable', () => {
  beforeEach(() => {
    useInventoryStore.setState({ search: '', selection: undefined, tests: {} })
  })

  it('lists every server with its address and groups', () => {
    render(<HostTable model={model} />)
    const web = screen.getByTestId('host-row-web01')
    expect(within(web).getByText('192.168.10.21')).toBeInTheDocument()
    expect(within(web).getByText('webserver')).toBeInTheDocument()
    expect(within(web).getByText('prod')).toBeInTheDocument()
    // No address: a dash. No group: says so.
    expect(within(screen.getByTestId('host-row-db01')).getByText('–')).toBeInTheDocument()
    expect(
      within(screen.getByTestId('host-row-nas01')).getByText('keine Gruppe'),
    ).toBeInTheDocument()
  })

  it('selects a server on a click, in the same way as the tree', async () => {
    render(<HostTable model={model} />)
    await userEvent.click(screen.getByTestId('host-row-db01'))
    expect(useInventoryStore.getState().selection).toEqual({ kind: 'host', name: 'db01' })
    expect(screen.getByTestId('host-row-db01')).toHaveAttribute('aria-selected', 'true')
  })

  it('searches by name, group and address', () => {
    useInventoryStore.setState({ search: 'webserver' })
    const { rerender } = render(<HostTable model={model} />)
    expect(screen.getAllByTestId(/^host-row-/)).toHaveLength(1)
    useInventoryStore.setState({ search: '10.50' })
    rerender(<HostTable model={model} />)
    expect(screen.getByTestId('host-row-nas01')).toBeInTheDocument()
    useInventoryStore.setState({ search: 'zzz' })
    rerender(<HostTable model={model} />)
    expect(screen.getByTestId('inventory-no-match')).toBeInTheDocument()
  })

  it('shows the last connection test as the dot of the row', () => {
    useInventoryStore.setState({
      tests: {
        web01: { host: 'web01', outcome: 'reachable' },
        nas01: { host: 'nas01', outcome: 'unreachable' },
      } as never,
    })
    render(<HostTable model={model} />)
    expect(screen.getByTestId('list-dot-web01')).toHaveAttribute('data-outcome', 'reachable')
    expect(screen.getByTestId('list-dot-nas01')).toHaveAttribute('data-outcome', 'unreachable')
    expect(screen.getByTestId('list-dot-db01')).toHaveAttribute('data-outcome', 'untested')
  })
})
