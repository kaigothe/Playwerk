import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useEditorStore } from '@renderer/stores/editor-store'
import { useInventoryStore } from '@renderer/stores/inventory-store'
import { useTemplateStore } from '@renderer/stores/template-store'
import { PreviewTab } from './preview-tab'

beforeEach(() => {
  useTemplateStore.getState().reset()
  useInventoryStore.setState({
    result: {
      status: 'ok',
      source: 'inventory/hosts.yml',
      model: { hosts: { web02: {}, web01: {} }, groups: {} } as never,
    },
  })
})

describe('PreviewTab', () => {
  it('asks for a template when the open file is none', () => {
    render(<PreviewTab path="roles/web/tasks/main.yml" />)
    expect(screen.getByTestId('preview-none')).toBeInTheDocument()
    render(<PreviewTab path={undefined} />)
  })

  it('offers the servers of the inventory, takes the first, and renders for the chosen one with line numbers', async () => {
    const user = userEvent.setup()
    vi.spyOn(window.playwerk.template, 'context').mockResolvedValue({
      ok: true,
      value: { plays: [{ playbook: 'site.yml', play: 'Web' }], dests: ['/etc/site.conf'] },
    })
    const spy = vi.spyOn(window.playwerk.template, 'render').mockResolvedValue({
      ok: true,
      value: { status: 'ok', text: 'a\nb\n', fromRole: ['port'], ms: 12 },
    })
    render(<PreviewTab path="templates/site.j2" />)
    await waitFor(() => expect(screen.getByTestId('preview-host')).toHaveValue('web01'))
    await user.selectOptions(screen.getByTestId('preview-host'), 'web02')
    await user.selectOptions(await screen.findByTestId('preview-play'), 'site.yml\nWeb')
    await user.click(screen.getByTestId('preview-render'))
    expect(await screen.findByTestId('preview-output')).toHaveTextContent('1a2b')
    expect(screen.getByTestId('preview-summary')).toHaveTextContent('Gerendert für web02 in 12 ms.')
    expect(screen.getByTestId('preview-from-role')).toHaveTextContent('Aus der Rolle: port')
    expect(spy).toHaveBeenCalledWith({
      path: 'templates/site.j2',
      host: 'web02',
      play: { playbook: 'site.yml', play: 'Web' },
    })
  })

  it('shows a mistake with its message and a button to the line', async () => {
    const user = userEvent.setup()
    vi.spyOn(window.playwerk.template, 'context').mockResolvedValue({
      ok: true,
      value: { plays: [], dests: [] },
    })
    vi.spyOn(window.playwerk.template, 'render').mockResolvedValue({
      ok: true,
      value: { status: 'error', message: "'port' is undefined", line: 7 },
    })
    const open = vi.fn().mockResolvedValue(undefined)
    useEditorStore.setState({ openFile: open })
    render(<PreviewTab path="templates/site.j2" />)
    await waitFor(() => expect(screen.getByTestId('preview-host')).toHaveValue('web01'))
    await user.click(screen.getByTestId('preview-render'))
    expect(await screen.findByTestId('preview-problem')).toHaveTextContent("'port' is undefined")
    await user.click(screen.getByTestId('preview-goto-line'))
    expect(open).toHaveBeenCalledWith('templates/site.j2', { line: 7 })
  })

  it('compares with a target on the server, and shows added and removed lines', async () => {
    const user = userEvent.setup()
    vi.spyOn(window.playwerk.template, 'context').mockResolvedValue({
      ok: true,
      value: { plays: [], dests: [] },
    })
    const diff = vi.spyOn(window.playwerk.template, 'diff').mockResolvedValue({
      ok: true,
      value: {
        status: 'ok',
        changed: true,
        diff: '--- before: /etc/x\n+++ after: t\n@@ -1 +1 @@\n-old\n+new',
      },
    })
    render(<PreviewTab path="templates/site.j2" />)
    await waitFor(() => expect(screen.getByTestId('preview-host')).toHaveValue('web01'))
    expect(screen.getByTestId('preview-diff')).toBeDisabled()
    await user.type(screen.getByTestId('preview-dest'), '/etc/x')
    await user.click(screen.getByTestId('preview-diff'))
    const output = await screen.findByTestId('preview-diff-output')
    expect(output).toHaveTextContent('+new')
    expect(output.querySelectorAll('.pw-diff-add')).toHaveLength(1)
    expect(output.querySelectorAll('.pw-diff-del')).toHaveLength(1)
    expect(diff).toHaveBeenCalledWith({ path: 'templates/site.j2', host: 'web01', dest: '/etc/x' })
    expect(screen.getByTestId('preview-summary')).toHaveTextContent('nichts wurde geändert')
  })
})
