import { describe, expect, it } from 'vitest'
import { autostartDir, desktopEntry } from './autostart'

describe('autostart', () => {
  it('writes a desktop entry that starts the app hidden, quoting a path with spaces', () => {
    const text = desktopEntry('/opt/Play werk/playwerk')
    expect(text).toContain('Exec="/opt/Play werk/playwerk" --hidden')
    expect(text.startsWith('[Desktop Entry]\nType=Application')).toBe(true)
  })

  it('uses XDG_CONFIG_HOME when set, else ~/.config', () => {
    expect(autostartDir('/home/k', undefined)).toBe('/home/k/.config/autostart')
    expect(autostartDir('/home/k', '/cfg')).toBe('/cfg/autostart')
  })
})
