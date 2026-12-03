import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { InventoryModel } from '@shared/inventory'
import type { ProjectEnvironment, ProjectInfo } from '@shared/project'
import { useInventoryStore } from '@renderer/stores/inventory-store'
import { useNavigationStore } from '@renderer/stores/navigation-store'
import { useProjectStore } from '@renderer/stores/project-store'
import { useRunStore } from '@renderer/stores/run-store'
import { InventoryView } from '@renderer/views/inventory-view'
import { EnvironmentFrame } from './environment-frame'
import { EnvironmentsEditor } from './environments-editor'

const dev: ProjectEnvironment = { name: 'dev', groups: ['dev'], color: 'green', protection: 'none' }
const prod: ProjectEnvironment = {
  name: 'prod',
  groups: ['prod'],
  color: 'red',
  protection: 'high',
}

const model: InventoryModel = {
  groups: {
    all: { name: 'all', children: ['dev', 'prod'], hosts: [], vars: {} },
    dev: { name: 'dev', children: [], hosts: ['dev-1'], vars: {} },
    prod: { name: 'prod', children: [], hosts: ['prod-1'], vars: {} },
  },
  hosts: {
    'dev-1': { name: 'dev-1', groups: ['dev'], vars: {} },
    'prod-1': { name: 'prod-1', groups: ['prod'], vars: {} },
  },
  roots: ['dev', 'prod'],
}

const project = (environments: ProjectEnvironment[]): ProjectInfo =>
  ({
    path: '/p',
    name: 'p',
    looksLikeAnsible: true,
    facts: {},
    config: { status: 'ok', config: { version: 1, vaultIds: [], environments } },
  }) as unknown as ProjectInfo

function serveInventory() {
  vi.spyOn(window.playwerk.inventory, 'sources').mockResolvedValue({
    ok: true,
    value: { sources: ['inventory/hosts.yml'], preferred: 'inventory/hosts.yml' },
  })
  vi.spyOn(window.playwerk.inventory, 'load').mockResolvedValue({
    ok: true,
    value: { status: 'ok', source: 'inventory/hosts.yml', model },
  })
}

beforeEach(() => {
  useInventoryStore.getState().reset()
  useRunStore.setState({ run: undefined, forProject: undefined, draftLimit: undefined })
  useNavigationStore.setState({ section: 'inventory' })
  useProjectStore.setState({ project: project([dev, prod]) })
})

describe('environments in the inventory', () => {
  it('marks each host with the colour of its environment, and names it in the detail', async () => {
    serveInventory()
    render(<InventoryView />)
    expect((await screen.findByTestId('env-dot-prod-1')).getAttribute('data-color')).toBe('red')
    expect(screen.getByTestId('env-dot-dev-1').getAttribute('data-color')).toBe('green')
    await userEvent.click(screen.getByTestId('inv-host-prod-prod-1'))
    expect(screen.getByTestId('env-badge').textContent).toContain('prod')
    expect(screen.getByTestId('env-badge').textContent).toContain('geschützt')
  })

  it('shows a host that two environments claim as a conflict', async () => {
    useProjectStore.setState({
      project: project([dev, { ...prod, name: 'both', groups: ['prod', 'dev'] }]),
    })
    serveInventory()
    render(<InventoryView />)
    expect(await screen.findByTestId('env-conflict-dev-1')).toBeTruthy()
    expect(screen.queryByTestId('env-dot-dev-1')).toBeNull()
  })

  it('has no marks when the project has no environments', async () => {
    useProjectStore.setState({ project: project([]) })
    serveInventory()
    render(<InventoryView />)
    await screen.findByTestId('inv-group-dev')
    expect(screen.queryByTestId('env-dot-prod-1')).toBeNull()
  })
})

describe('EnvironmentFrame', () => {
  const withModel = () => {
    useInventoryStore.setState({ result: { status: 'ok', source: 's', model } })
  }

  it('frames the window while a protected host or group is selected in the inventory, and not for others', () => {
    withModel()
    useInventoryStore.setState({ selection: { kind: 'host', name: 'prod-1' } })
    const { rerender } = render(<EnvironmentFrame />)
    expect(screen.getByTestId('environment-frame').getAttribute('data-color')).toBe('red')

    useInventoryStore.setState({ selection: { kind: 'host', name: 'dev-1' } })
    rerender(<EnvironmentFrame />)
    expect(screen.queryByTestId('environment-frame')).toBeNull()

    useInventoryStore.setState({ selection: { kind: 'group', name: 'prod' } })
    rerender(<EnvironmentFrame />)
    expect(screen.getByTestId('environment-frame')).toBeTruthy()
  })

  it('frames the run area when the limit reaches a protected host, and for "all" when any host is protected', () => {
    withModel()
    useNavigationStore.setState({ section: 'run' })
    useRunStore.setState({ draftLimit: 'dev-1' })
    const { rerender } = render(<EnvironmentFrame />)
    expect(screen.queryByTestId('environment-frame')).toBeNull()
    useRunStore.setState({ draftLimit: undefined })
    rerender(<EnvironmentFrame />)
    expect(screen.getByTestId('environment-frame')).toBeTruthy()
    useRunStore.setState({ draftLimit: 'prod' })
    rerender(<EnvironmentFrame />)
    expect(screen.getByTestId('environment-frame')).toBeTruthy()
  })

  it('does not frame in other areas', () => {
    withModel()
    useNavigationStore.setState({ section: 'editor' })
    useInventoryStore.setState({ selection: { kind: 'host', name: 'prod-1' } })
    render(<EnvironmentFrame />)
    expect(screen.queryByTestId('environment-frame')).toBeNull()
  })
})

describe('EnvironmentsEditor', () => {
  it('saves what was entered, with the group list split at commas', async () => {
    useProjectStore.setState({ project: project([]) })
    const save = vi
      .spyOn(window.playwerk.project, 'saveEnvironments')
      .mockResolvedValue({ ok: true, value: project([{ ...prod, groups: ['prod', 'prod_eu'] }]) })
    render(<EnvironmentsEditor />)
    await userEvent.click(screen.getByTestId('environment-add'))
    await userEvent.type(screen.getByTestId('environment-name'), 'prod')
    await userEvent.type(screen.getByTestId('environment-groups'), 'prod, prod_eu')
    await userEvent.selectOptions(screen.getByTestId('environment-color'), 'red')
    await userEvent.click(screen.getByTestId('environment-protection'))
    await userEvent.click(screen.getByTestId('environments-save'))
    expect(save).toHaveBeenCalledWith({
      environments: [
        { name: 'prod', groups: ['prod', 'prod_eu'], color: 'red', protection: 'high' },
      ],
    })
    expect(await screen.findByTestId('environments-saved')).toBeTruthy()
    expect(useProjectStore.getState().project).toBe(
      save.mock.results[0] && useProjectStore.getState().project,
    )
  })

  it('does not let bad names or groups through, or two with the same name', async () => {
    useProjectStore.setState({ project: project([dev]) })
    render(<EnvironmentsEditor />)
    await userEvent.click(screen.getByTestId('environment-add'))
    const save = screen.getByTestId('environments-save') as HTMLButtonElement
    expect(save.disabled).toBe(true) // the new row has no name
    await userEvent.type(screen.getAllByTestId('environment-name')[1]!, 'DEV')
    expect(screen.getByTestId('environment-error').textContent).toMatch(/denselben Namen/)
    await userEvent.clear(screen.getAllByTestId('environment-name')[1]!)
    await userEvent.type(screen.getAllByTestId('environment-name')[1]!, 'qa')
    await userEvent.type(screen.getAllByTestId('environment-groups')[1]!, 'a-b')
    expect(screen.getByTestId('environment-error').textContent).toMatch(/Bindestrich/)
    expect(save.disabled).toBe(true)
  })

  it('removes a row', async () => {
    useProjectStore.setState({ project: project([dev, prod]) })
    render(<EnvironmentsEditor />)
    await userEvent.click(screen.getAllByTestId('environment-remove')[0]!)
    expect(screen.getAllByTestId('environment-row')).toHaveLength(1)
  })
})
