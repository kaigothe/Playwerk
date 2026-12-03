import { beforeEach, describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { App } from './App'
import { useThemeStore } from './stores/theme-store'

describe('App', () => {
  beforeEach(() => {
    useThemeStore.setState({ theme: 'dark' })
  })

  it('shows the German tagline by default', () => {
    render(<App />)
    expect(screen.getByText('Was bei jedem Server ankommt – und woher es kommt.')).toBeVisible()
  })

  it('shows the version loaded from the main process', async () => {
    render(<App />)
    expect(await screen.findByText(/Version 0\.0\.0-test · Electron 0\.0\.0-test/)).toBeVisible()
  })

  it('switches between dark and light theme', async () => {
    const user = userEvent.setup()
    render(<App />)
    expect(document.documentElement).toHaveClass('dark')

    await user.click(screen.getByRole('button', { name: 'Helles Design verwenden' }))
    expect(document.documentElement).not.toHaveClass('dark')

    await user.click(screen.getByRole('button', { name: 'Dunkles Design verwenden' }))
    expect(document.documentElement).toHaveClass('dark')
  })
})
