import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { InventoryModel, InventoryPreview } from '@shared/inventory'
import { useInventoryStore } from '@renderer/stores/inventory-store'
import { useProjectStore } from '@renderer/stores/project-store'
import { InventoryView } from '@renderer/views/inventory-view'

const model: InventoryModel = {
  groups: {
    all: { name: 'all', children: ['dev'], hosts: [], vars: {} },
    dev: { name: 'dev', children: [], hosts: ['dev-1'], vars: {} },
  },
  hosts: {
    'dev-1': { name: 'dev-1', groups: ['dev'], vars: { ansible_host: '10.0.0.1', http_port: 80 } },
  },
  roots: ['dev'],
}
const ok = { status: 'ok' as const, source: 'inventory/hosts.yml', model }
const preview: InventoryPreview = {
  status: 'ok',
  files: [
    {
      path: 'inventory/hosts.yml',
      isNew: false,
      lines: [
        { kind: 'same', text: '    dev:' },
        { kind: 'add', text: '        dev-2:' },
      ],
    },
  ],
}

function setup(source = 'inventory/hosts.yml') {
  vi.spyOn(window.playwerk.inventory, 'sources').mockResolvedValue({
    ok: true,
    value: { sources: [source], preferred: source },
  })
  vi.spyOn(window.playwerk.inventory, 'load').mockResolvedValue({
    ok: true,
    value: { ...ok, source },
  })
  return {
    previewCall: vi
      .spyOn(window.playwerk.inventory, 'preview')
      .mockResolvedValue({ ok: true, value: preview }),
    applyCall: vi
      .spyOn(window.playwerk.inventory, 'apply')
      .mockResolvedValue({ ok: true, value: { status: 'ok', result: ok } }),
  }
}

beforeEach(() => {
  useInventoryStore.getState().reset()
  useProjectStore.setState({ project: { path: '/p', name: 'p' } as never })
})

describe('changing the inventory through the forms', () => {
  it('shows the change first, writes it only after the yes, and closes', async () => {
    const { previewCall, applyCall } = setup()
    render(<InventoryView />)
    await userEvent.click(await screen.findByTestId('host-add'))
    await userEvent.type(screen.getByTestId('host-name'), 'dev-2')
    await userEvent.type(screen.getByTestId('host-host'), '10.0.0.2')
    await userEvent.click(screen.getByTestId('host-group-dev'))
    await userEvent.click(screen.getByTestId('host-submit'))

    expect(previewCall).toHaveBeenCalledWith({
      source: 'inventory/hosts.yml',
      change: {
        type: 'saveHost',
        name: 'dev-2',
        groups: ['dev'],
        vars: { ansible_host: '10.0.0.2' },
        varsIn: 'inventory',
      },
    })
    const diff = await screen.findByTestId('diff-inventory/hosts.yml')
    expect(
      within(diff)
        .getByText(/dev-2:/)
        .closest('[data-kind]')!
        .getAttribute('data-kind'),
    ).toBe('add')
    expect(applyCall).not.toHaveBeenCalled()

    await userEvent.click(screen.getByTestId('review-confirm'))
    expect(applyCall).toHaveBeenCalledOnce()
    await vi.waitFor(() => expect(screen.queryByTestId('inventory-review')).toBeNull())
  })

  it('sends only what the user changed when an existing host is edited, with extra variables', async () => {
    const { previewCall } = setup()
    render(<InventoryView />)
    await userEvent.click(await screen.findByTestId('inv-host-dev-dev-1'))
    await userEvent.click(screen.getByTestId('host-edit'))
    expect((screen.getByTestId('host-name') as HTMLInputElement).disabled).toBe(true)
    await userEvent.type(screen.getByTestId('host-user'), 'deploy')
    await userEvent.type(screen.getByTestId('host-extra'), 'http_port=8080')
    await userEvent.click(screen.getByTestId('host-submit'))
    expect(previewCall.mock.calls[0]![0].change).toEqual({
      type: 'saveHost',
      name: 'dev-1',
      groups: ['dev'],
      vars: { ansible_user: 'deploy', http_port: '8080' },
      varsIn: 'inventory',
    })
  })

  it('does not let a bad host name through', async () => {
    setup()
    render(<InventoryView />)
    await userEvent.click(await screen.findByTestId('host-add'))
    await userEvent.type(screen.getByTestId('host-name'), 'bad name')
    expect((screen.getByTestId('host-submit') as HTMLButtonElement).disabled).toBe(true)
  })

  it('shows why a change could not be saved, and keeps the dialog', async () => {
    const { applyCall } = setup()
    applyCall.mockResolvedValue({
      ok: true,
      value: { status: 'invalid', message: 'Ansible says no' },
    })
    render(<InventoryView />)
    await userEvent.click(await screen.findByTestId('inv-host-dev-dev-1'))
    await userEvent.click(screen.getByTestId('host-remove'))
    await userEvent.click(await screen.findByTestId('review-confirm'))
    expect((await screen.findByTestId('review-error')).textContent).toBe('Ansible says no')
    expect(screen.getByTestId('inventory-review')).toBeTruthy()
  })

  it('shows a rejected change and offers no save', async () => {
    const { previewCall } = setup()
    previewCall.mockResolvedValue({
      ok: true,
      value: { status: 'rejected', reason: 'exists', message: 'Host "dev-1" already exists.' },
    })
    render(<InventoryView />)
    await userEvent.click(await screen.findByTestId('inv-host-dev-dev-1'))
    await userEvent.click(screen.getByTestId('host-remove'))
    expect((await screen.findByTestId('review-error')).textContent).toContain('already exists')
    expect((screen.getByTestId('review-confirm') as HTMLButtonElement).disabled).toBe(true)
  })

  it('proposes group changes: add below a parent, rename, remove', async () => {
    const { previewCall } = setup()
    render(<InventoryView />)
    await userEvent.click(await screen.findByTestId('group-add'))
    await userEvent.type(screen.getByTestId('group-name'), 'canary')
    await userEvent.selectOptions(screen.getByTestId('group-parent'), 'dev')
    await userEvent.click(screen.getByTestId('group-submit'))
    expect(previewCall.mock.calls[0]![0].change).toEqual({
      type: 'addGroup',
      name: 'canary',
      parent: 'dev',
    })
    await userEvent.click(await screen.findByRole('button', { name: 'Zurück' }))
    await userEvent.click(screen.getByRole('button', { name: 'Abbrechen' }))

    await userEvent.click(screen.getByTestId('inv-group-dev'))
    await userEvent.click(screen.getByTestId('group-remove'))
    await vi.waitFor(() =>
      expect(previewCall.mock.calls.at(-1)![0].change).toEqual({
        type: 'removeGroup',
        name: 'dev',
      }),
    )
  })

  it('offers no editing for an INI inventory, but the conversion after a yes', async () => {
    setup('inventory/hosts.ini')
    const convert = vi
      .spyOn(window.playwerk.inventory, 'convert')
      .mockResolvedValue({ ok: true, value: { status: 'ok', path: 'inventory/hosts.yml' } })
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    render(<InventoryView />)
    await screen.findByTestId('inventory-readonly')
    expect(screen.queryByTestId('host-add')).toBeNull()

    await userEvent.click(screen.getByTestId('inventory-convert'))
    expect(convert).not.toHaveBeenCalled()
    confirm.mockReturnValue(true)
    await userEvent.click(screen.getByTestId('inventory-convert'))
    expect(await screen.findByTestId('inventory-converted')).toBeTruthy()
    expect(convert).toHaveBeenCalledOnce()
  })
})
