import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render } from '@testing-library/react'
import type { LspEvent } from '@shared/lsp'
import { useLspStore } from '@renderer/stores/lsp-store'
import { useProjectStore } from '@renderer/stores/project-store'
import { useLsp } from './use-lsp'

function Harness() {
  useLsp()
  return null
}

const project = {
  path: '/work/demo',
  name: 'demo',
  looksLikeAnsible: true,
  config: { status: 'none' as const },
  facts: {
    hasAnsibleCfg: true,
    inventories: [],
    hasPlaybooksDir: false,
    hasRolesDir: false,
    hasCollectionsRequirements: false,
  },
}

beforeEach(() => {
  useLspStore.getState().reset()
  useProjectStore.setState({ project: null })
})

describe('useLsp', () => {
  it('follows the stream of the language server while a project is open, and stops when it closes', () => {
    const cancel = vi.fn()
    let deliver: (event: LspEvent) => void = () => undefined
    vi.spyOn(window.playwerk.lsp, 'events').mockImplementation((_input, handlers) => {
      deliver = handlers.onData
      return cancel
    })
    useProjectStore.setState({ project })
    const { unmount } = render(<Harness />)

    deliver({ type: 'status', status: { state: 'ready' } })
    deliver({
      type: 'diagnostics',
      path: 'a.yml',
      diagnostics: [
        {
          line: 1,
          column: 1,
          endLine: 1,
          endColumn: 2,
          severity: 'error',
          message: 'm',
          source: 's',
        },
      ],
    })
    expect(useLspStore.getState().status.state).toBe('ready')
    expect(useLspStore.getState().diagnostics['a.yml']).toHaveLength(1)

    unmount()
    expect(cancel).toHaveBeenCalled()
  })

  it('does not listen without a project', () => {
    const events = vi.spyOn(window.playwerk.lsp, 'events')
    render(<Harness />)
    expect(events).not.toHaveBeenCalled()
  })

  it('starts clean for another project', () => {
    vi.spyOn(window.playwerk.lsp, 'events').mockReturnValue(() => undefined)
    useLspStore.setState({ status: { state: 'ready' }, diagnostics: { 'old.yml': [] } })
    useProjectStore.setState({ project })
    render(<Harness />)
    expect(useLspStore.getState().status.state).toBe('stopped')
    expect(useLspStore.getState().diagnostics).toEqual({})
  })
})
