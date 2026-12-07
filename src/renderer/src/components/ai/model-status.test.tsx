import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { AiModelStatus } from '@shared/ai'
import { useAiStore } from '@renderer/stores/ai-store'
import { ModelProgress } from './model-status'

const model = (over: Partial<AiModelStatus>): AiModelStatus => ({
  state: 'absent',
  doneBytes: 0,
  totalBytes: 171_000_000,
  dir: '/data/ai-models/x',
  ...over,
})

beforeEach(() => {
  useAiStore.setState({ model: undefined, test: undefined })
})

describe('the model download in the window', () => {
  it('shows nothing before the state is known', () => {
    render(<ModelProgress />)
    expect(screen.queryByTestId('ai-model')).toBeNull()
  })

  it('offers the download when the model is absent, and asks the main process', async () => {
    useAiStore.setState({ model: model({}) })
    const download = vi.spyOn(window.playwerk.ai, 'download')
    render(<ModelProgress />)
    expect(screen.getByTestId('ai-model-text').textContent).toContain('163 MB')
    await userEvent.click(screen.getByTestId('ai-download'))
    expect(download).toHaveBeenCalled()
  })

  it('shows the progress with percent and a way to stop', async () => {
    useAiStore.setState({
      model: model({ state: 'downloading', doneBytes: 85_500_000 }),
    })
    const cancel = vi.spyOn(window.playwerk.ai, 'cancelDownload')
    render(<ModelProgress />)
    expect(screen.getByTestId('ai-model-text').textContent).toContain('50 %')
    expect(screen.getByTestId('ai-progress')).toHaveAttribute('value', '85500000')
    expect(screen.queryByTestId('ai-download')).toBeNull()
    await userEvent.click(screen.getByTestId('ai-cancel'))
    expect(cancel).toHaveBeenCalled()
  })

  it('offers to go on with a part that is there, and to try again after a failure with the reason', () => {
    useAiStore.setState({ model: model({ state: 'partial', doneBytes: 40_000_000 }) })
    const { rerender } = render(<ModelProgress />)
    expect(screen.getByTestId('ai-download').textContent).toContain('Fortsetzen')
    useAiStore.setState({ model: model({ state: 'failed', error: 'network' }) })
    rerender(<ModelProgress />)
    expect(screen.getByTestId('ai-model-text').textContent).toContain('keine Verbindung')
    expect(screen.getByTestId('ai-download').textContent).toContain('Noch einmal')
  })

  it('has nothing to offer when the model is ready', () => {
    useAiStore.setState({ model: model({ state: 'ready', doneBytes: 171_000_000 }) })
    render(<ModelProgress />)
    expect(screen.getByTestId('ai-model-text').textContent).toContain('bereit')
    expect(screen.queryByTestId('ai-download')).toBeNull()
    expect(screen.queryByTestId('ai-cancel')).toBeNull()
  })
})
