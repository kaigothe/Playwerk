import { beforeEach, describe, expect, it } from 'vitest'
import { vi } from 'vitest'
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

  describe('install dialog', () => {
    const info = (promptToInstall: boolean) => ({
      ok: true as const,
      value: {
        version: '0.0.0-test',
        platform: 'darwin',
        promptToInstall,
        versions: { electron: '0', chrome: '0', node: '0' },
      },
    })

    it('opens by itself when required tools are missing', async () => {
      vi.spyOn(window.playwerk.app, 'getInfo').mockResolvedValue(info(true))
      render(<App />)
      expect(await screen.findByTestId('install-dialog')).toBeVisible()
    })

    it('stays closed in automated tests, but can be opened from the environment view', async () => {
      vi.spyOn(window.playwerk.app, 'getInfo').mockResolvedValue(info(false))
      const user = userEvent.setup()
      render(<App />)
      await user.click(await screen.findByTestId('open-install'))
      expect(await screen.findByTestId('install-dialog')).toBeVisible()
    })

    it('stays closed once the user has dismissed it', async () => {
      vi.spyOn(window.playwerk.app, 'getInfo').mockResolvedValue(info(true))
      const user = userEvent.setup()
      render(<App />)
      await screen.findByTestId('install-dialog')
      await user.keyboard('{Escape}')
      await screen.findByTestId('environment-summary')
      expect(screen.queryByTestId('install-dialog')).not.toBeInTheDocument()
    })
  })
})
