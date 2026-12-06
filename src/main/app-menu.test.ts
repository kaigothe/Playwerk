import { describe, expect, it, vi } from 'vitest'
import { appMenuLabels, appMenuTemplate, terminalMenu } from './app-menu'

const submenu = (item: ReturnType<typeof terminalMenu>) =>
  item.submenu as { label?: string; enabled?: boolean; click?: () => void; type?: string }[]

describe('the Terminal menu', () => {
  it('lists each connected server and a disconnect-all entry', () => {
    const disconnect = vi.fn()
    const items = submenu(terminalMenu(appMenuLabels('de'), ['web1', 'db1'], disconnect))
    expect(items.map((i) => i.label)).toEqual([
      'Verbindung trennen: web1',
      'Verbindung trennen: db1',
      undefined,
      'Alle Verbindungen trennen',
    ])
    items[1]!.click!()
    expect(disconnect).toHaveBeenLastCalledWith('db1')
    items[3]!.click!()
    expect(disconnect).toHaveBeenLastCalledWith()
  })

  it('has nothing to click without connections', () => {
    const items = submenu(terminalMenu(appMenuLabels('en'), [], vi.fn()))
    expect(items[0]).toMatchObject({ label: 'No connections', enabled: false })
    expect(items.at(-1)).toMatchObject({ label: 'Disconnect all', enabled: false })
  })

  it('sits in the standard menus, with the app menu only on macOS', () => {
    const terminal = terminalMenu(appMenuLabels('en'), [], vi.fn())
    const roles = (platform: NodeJS.Platform) =>
      appMenuTemplate(platform, terminal).map((i) => i.role ?? i.label)
    expect(roles('darwin')).toEqual([
      'appMenu',
      'fileMenu',
      'editMenu',
      'viewMenu',
      'Terminal',
      'windowMenu',
    ])
    expect(roles('linux')).toEqual(['fileMenu', 'editMenu', 'viewMenu', 'Terminal', 'windowMenu'])
  })
})
