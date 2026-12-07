import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useInventoryStore } from '@renderer/stores/inventory-store'
import { useJinjaStore } from '@renderer/stores/jinja-store'
import { JinjaTab } from './jinja-tab'

beforeEach(() => {
  localStorage.clear()
  useJinjaStore.setState({
    input: '',
    host: '',
    extraVars: '',
    result: undefined,
    history: [],
    variableNames: [],
    running: false,
    error: undefined,
  })
  useInventoryStore.setState({
    result: { status: 'ok', source: 'i.yml', model: { hosts: { web01: {} }, groups: {} } as never },
  })
})

describe('JinjaTab', () => {
  it('evaluates with the button and with Ctrl+Enter, and shows the type and the value', async () => {
    const user = userEvent.setup()
    const evaluate = vi.spyOn(window.playwerk.template, 'evaluate').mockResolvedValue({
      ok: true,
      value: {
        status: 'ok',
        type: 'list',
        value: [1, 2, 3],
        text: '[\n  1,\n  2,\n  3\n]',
        ms: 40,
      },
    })
    render(<JinjaTab />)
    expect(screen.getByTestId('jinja-run')).toBeDisabled()
    await user.type(screen.getByTestId('jinja-input'), '[[3, 1, 2] | sort')
    await user.click(screen.getByTestId('jinja-run'))
    expect(await screen.findByTestId('jinja-type')).toHaveTextContent('Liste')
    expect(screen.getByTestId('jinja-result')).toHaveTextContent('1,')
    expect(evaluate).toHaveBeenCalledWith({ input: '[3, 1, 2] | sort' })

    fireEvent.keyDown(screen.getByTestId('jinja-input'), { key: 'Enter', ctrlKey: true })
    await waitFor(() => expect(evaluate).toHaveBeenCalledTimes(2))
  })

  it('shows a mistake, with the line when there is one', async () => {
    const user = userEvent.setup()
    vi.spyOn(window.playwerk.template, 'evaluate').mockResolvedValue({
      ok: true,
      value: { status: 'error', message: "'x' is undefined", line: 3 },
    })
    render(<JinjaTab />)
    await user.type(screen.getByTestId('jinja-input'), '{{{{ x }}')
    await user.click(screen.getByTestId('jinja-run'))
    expect(await screen.findByTestId('jinja-problem')).toHaveTextContent("'x' is undefined")
    expect(screen.getByTestId('jinja-problem')).toHaveTextContent('Zeile 3')
  })

  it('completes variable names from the server and the own values, with Tab or a click', async () => {
    const user = userEvent.setup()
    vi.spyOn(window.playwerk.live, 'host').mockResolvedValue({
      ok: true,
      value: {
        status: 'ok',
        live: { vars: { http_port: 80, http_proxy: 'x' }, playVars: {} },
        loadedAt: 'x',
      },
    })
    render(<JinjaTab />)
    await user.selectOptions(screen.getByTestId('jinja-host'), 'web01')
    await waitFor(() => expect(useJinjaStore.getState().variableNames).toContain('http_port'))
    await user.type(screen.getByTestId('jinja-input'), 'http_p')
    expect(await screen.findByTestId('jinja-suggestion-http_port')).toBeInTheDocument()
    expect(screen.getByTestId('jinja-suggestion-http_proxy')).toBeInTheDocument()
    await user.keyboard('{Tab}')
    expect(screen.getByTestId('jinja-input')).toHaveValue('http_port')

    // The own values count too.
    await user.clear(screen.getByTestId('jinja-input'))
    fireEvent.change(screen.getByTestId('jinja-extra'), { target: { value: 'my_special: 1' } })
    await user.type(screen.getByTestId('jinja-input'), 'my_sp')
    await user.click(await screen.findByTestId('jinja-suggestion-my_special'))
    expect(screen.getByTestId('jinja-input')).toHaveValue('my_special')
  })

  it('completes filters after a pipe from the module index', async () => {
    const user = userEvent.setup()
    const search = vi.spyOn(window.playwerk.modules, 'search').mockResolvedValue({
      ok: true,
      value: {
        hits: [
          {
            name: 'ansible.builtin.upper',
            type: 'filter',
            collection: 'ansible.builtin',
            shortDescription: 'x',
          },
          {
            name: 'community.general.upcase',
            type: 'filter',
            collection: 'community.general',
            shortDescription: 'x',
          },
        ],
        total: 2,
        collections: [],
        status: { state: 'ready', count: 2, fromCache: false, problems: 0 },
        ai: { state: 'off' },
      },
    })
    render(<JinjaTab />)
    await user.type(screen.getByTestId('jinja-input'), "'a' | up")
    expect(await screen.findByTestId('jinja-suggestion-upper')).toBeInTheDocument()
    expect(screen.getByTestId('jinja-suggestion-community.general.upcase')).toBeInTheDocument()
    expect(search).toHaveBeenLastCalledWith({ query: 'up', type: 'filter', limit: 40 })
    await user.keyboard('{Tab}')
    expect(screen.getByTestId('jinja-input')).toHaveValue("'a' | upper")
  })

  it('asks the module index again while it is still being read, so the list fills by itself', async () => {
    const user = userEvent.setup()
    const upper = {
      name: 'ansible.builtin.upper',
      type: 'filter' as const,
      collection: 'ansible.builtin',
      shortDescription: 'x',
    }
    const reply = (hits: (typeof upper)[], state: 'building' | 'ready') => ({
      ok: true as const,
      value: {
        hits,
        total: hits.length,
        collections: [],
        status:
          state === 'building'
            ? { state: 'building' as const, phase: 'list' as const, done: 0, total: 0 }
            : { state: 'ready' as const, count: 1, fromCache: false, problems: 0 },
        ai: { state: 'off' as const },
      },
    })
    const search = vi
      .spyOn(window.playwerk.modules, 'search')
      .mockResolvedValueOnce(reply([], 'building'))
      .mockResolvedValueOnce(reply([], 'building'))
      .mockResolvedValue(reply([upper], 'ready'))
    render(<JinjaTab />)
    await user.type(screen.getByTestId('jinja-input'), "'a' | up")
    // Nothing is typed any more, and the list fills by itself once the index is there.
    expect(
      await screen.findByTestId('jinja-suggestion-upper', {}, { timeout: 8000 }),
    ).toBeInTheDocument()
    expect(search.mock.calls.length).toBeGreaterThanOrEqual(3)
  }, 15_000)

  it('lists what was tried and puts an entry back into the input', async () => {
    const user = userEvent.setup()
    useJinjaStore.setState({ history: ['1 + 2', 'a | upper'] })
    render(<JinjaTab />)
    await user.click(screen.getByText('Zuletzt ausprobiert'))
    await user.click(screen.getByRole('button', { name: '1 + 2' }))
    expect(screen.getByTestId('jinja-input')).toHaveValue('1 + 2')
  })
})
