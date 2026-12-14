import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import i18n from '@renderer/i18n'
import { EnvironmentProvider } from '@renderer/components/environment-context'
import { StatusBar } from './status-bar'

describe('StatusBar', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('de')
    vi.spyOn(window.playwerk.app, 'getInfo').mockResolvedValue({
      ok: true,
      value: {
        version: '0.2.0',
        platform: 'darwin',
        promptToInstall: false,
        versions: { electron: '45.6.0', chrome: '156.0.8078.114', node: '24.23.0' },
      },
    })
  })

  it('shows only the version of Playwerk on the right, and the other versions in the tooltip (M8-05)', async () => {
    render(
      <EnvironmentProvider>
        <StatusBar />
      </EnvironmentProvider>,
    )
    const line = await screen.findByText('Version 0.2.0')
    expect(line).toBe(screen.getByTestId('about-line'))
    for (const word of ['Electron', 'Chrome', 'Node']) expect(line.textContent).not.toContain(word)
    const tooltip = line.getAttribute('title') ?? ''
    expect(tooltip).toContain('Electron 45.6.0')
    expect(tooltip).toContain('Chrome 156.0.8078.114')
    expect(tooltip).toContain('Node 24.23.0')
  })
})
