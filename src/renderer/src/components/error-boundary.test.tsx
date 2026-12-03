import { afterEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ErrorBoundary } from './error-boundary'

function Broken(): never {
  throw new Error('kaputt im Test')
}

describe('ErrorBoundary', () => {
  afterEach(() => vi.restoreAllMocks())

  it('renders its children when nothing is wrong', () => {
    render(
      <ErrorBoundary>
        <p>alles gut</p>
      </ErrorBoundary>,
    )
    expect(screen.getByText('alles gut')).toBeVisible()
    expect(screen.queryByTestId('crash-screen')).not.toBeInTheDocument()
  })

  it('shows a message instead of a blank window, with the error in the details, and logs it', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    render(
      <ErrorBoundary>
        <Broken />
      </ErrorBoundary>,
    )

    expect(screen.getByRole('alert')).toHaveTextContent('Etwas ist schiefgelaufen')
    expect(screen.getByText('kaputt im Test')).toBeInTheDocument()
    expect(log).toHaveBeenCalledWith('The interface crashed', expect.any(Error), expect.any(String))
  })

  it('reloads the page on request', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const reload = vi.fn()
    vi.spyOn(window, 'location', 'get').mockReturnValue({ ...window.location, reload })
    render(
      <ErrorBoundary>
        <Broken />
      </ErrorBoundary>,
    )
    await userEvent.setup().click(screen.getByRole('button', { name: 'Neu laden' }))
    expect(reload).toHaveBeenCalledOnce()
  })
})
