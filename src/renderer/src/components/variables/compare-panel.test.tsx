import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useCompareStore } from '@renderer/stores/compare-store'
import { useInventoryStore } from '@renderer/stores/inventory-store'
import { useVariablesStore } from '@renderer/stores/variables-store'
import { ComparePanel } from './compare-panel'

const variable = (name: string, value: string, path: string, line: number) => ({
  name,
  winner: {
    name,
    value,
    isExpression: false,
    path,
    line,
    source: 'x',
    scope: 'host',
    certainty: 'certain',
  },
  overridden: [],
  reasons: [],
  uncertain: false,
  dependsOn: [],
})

const resolutions: Record<string, ReturnType<typeof variable>[]> = {
  web01: [
    variable('http_port', '80', 'host_vars/web01.yml', 2),
    variable('only_here', 'x', 'host_vars/web01.yml', 3),
    variable('env', 'dev', 'group_vars/all.yml', 1),
  ],
  web02: [
    variable('http_port', '8080', 'host_vars/web02.yml', 2),
    variable('env', 'dev', 'group_vars/all.yml', 1),
  ],
}

beforeEach(() => {
  useCompareStore.getState().reset()
  useCompareStore.setState({ onlyDifferences: true, category: '', search: '' })
  useVariablesStore.setState({ host: 'web01' })
  useInventoryStore.setState({
    result: {
      status: 'ok',
      source: 'i.yml',
      model: { hosts: { web01: {}, web02: {}, db01: {} }, groups: {} } as never,
    },
  })
  vi.spyOn(window.playwerk.model, 'host').mockImplementation(({ host }) =>
    Promise.resolve({
      ok: true,
      value: {
        status: 'ok',
        resolution: { host, groups: [], variables: resolutions[host] ?? [], encryptedFiles: [] },
      } as never,
    }),
  )
})

describe('ComparePanel', () => {
  it('compares the variables of the chosen server with another, and shows where each value is defined', async () => {
    render(<ComparePanel />)
    // The other server defaults to the first one that is not the chosen one (db01 has no variables here).
    await waitFor(() => expect(screen.getByTestId('compare-right')).toHaveValue('db01'))
    await userEvent.setup().selectOptions(screen.getByTestId('compare-right'), 'web02')
    const port = await screen.findByTestId('compare-row-variables-http_port')
    expect(port).toHaveAttribute('data-status', 'different')
    expect(within(port).getByText('host_vars/web01.yml:2')).toBeInTheDocument()
    expect(within(port).getByText('host_vars/web02.yml:2')).toBeInTheDocument()
    expect(screen.getByTestId('compare-row-variables-only_here')).toHaveAttribute(
      'data-status',
      'only-left',
    )
    expect(screen.queryByTestId('compare-row-variables-env')).not.toBeInTheDocument()
    expect(screen.getByTestId('compare-summary')).toHaveTextContent(
      '1 verschieden, 1 nur links, 0 nur rechts, 1 gleich',
    )
  })

  it('shows the equal rows too when asked, and filters by a word', async () => {
    const user = userEvent.setup()
    render(<ComparePanel />)
    await user.selectOptions(await screen.findByTestId('compare-right'), 'web02')
    await screen.findByTestId('compare-row-variables-http_port')
    await user.click(screen.getByTestId('compare-only-differences'))
    expect(screen.getByTestId('compare-row-variables-env')).toBeInTheDocument()
    await user.type(screen.getByTestId('compare-search'), 'only')
    expect(screen.getByTestId('compare-table').querySelectorAll('tbody tr')).toHaveLength(1)
  })

  it('adds what Ansible reports and the facts for both servers when asked', async () => {
    const user = userEvent.setup()
    vi.spyOn(window.playwerk.live, 'host').mockImplementation(({ host }) =>
      Promise.resolve({
        ok: true,
        value: {
          status: 'ok',
          live: {
            vars: { ansible_host: host === 'web01' ? '10.0.0.1' : '10.0.0.2' },
            playVars: {},
          },
          loadedAt: 'x',
        },
      }),
    )
    vi.spyOn(window.playwerk.live, 'facts').mockImplementation(({ host }) =>
      Promise.resolve({
        ok: true,
        value: {
          status: 'ok',
          facts: { os: { name: host === 'web01' ? 'Debian' : 'Rocky' } },
          collectedAt: 'x',
          cached: false,
        },
      }),
    )
    render(<ComparePanel />)
    await user.selectOptions(await screen.findByTestId('compare-right'), 'web02')
    await screen.findByTestId('compare-row-variables-http_port')
    await user.click(screen.getByTestId('compare-load-live'))
    expect(await screen.findByTestId('compare-row-live-ansible_host')).toHaveAttribute(
      'data-status',
      'different',
    )
    await user.click(screen.getByTestId('compare-load-facts'))
    expect(await screen.findByTestId('compare-row-facts-os.name')).toHaveAttribute(
      'data-status',
      'different',
    )
    await user.selectOptions(screen.getByTestId('compare-category'), 'facts')
    expect(screen.queryByTestId('compare-row-variables-http_port')).not.toBeInTheDocument()
  })

  it('says so when the variables of a server cannot be read', async () => {
    vi.spyOn(window.playwerk.model, 'host').mockResolvedValue({
      ok: true,
      value: { status: 'vault-locked' },
    })
    render(<ComparePanel />)
    expect(await screen.findByTestId('compare-problem')).toHaveTextContent('Vault')
  })

  it('asks to pick a server first', () => {
    useVariablesStore.setState({ host: undefined })
    render(<ComparePanel />)
    expect(screen.getByText(/Wähle links einen Server/)).toBeInTheDocument()
  })
})
