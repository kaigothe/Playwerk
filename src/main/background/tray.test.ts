import { describe, expect, it, vi } from 'vitest'
import type { AppNotification } from '@shared/notification'
import { notificationLabel, trayLabels, trayMenuTemplate } from './tray'

vi.mock('electron', () => ({ Menu: {}, nativeImage: {}, Tray: class {} }))

const note = (id: number, title: string, body = '', at = new Date(2026, 11, 7, 9, 5).getTime()) =>
  ({ id, title, body, at }) satisfies AppNotification

const handlers = () => ({
  onOpen: vi.fn(),
  onQuit: vi.fn(),
  onPause: vi.fn(),
  onNotification: vi.fn(),
})

describe('the tray menu', () => {
  it('has the window, the last notifications, pause and quit, in that order', () => {
    const template = trayMenuTemplate(trayLabels('de'), { paused: false, recent: [] }, handlers())
    expect(
      template.filter((entry) => entry.type !== 'separator').map((entry) => entry.label),
    ).toEqual([
      'Playwerk öffnen',
      'Letzte Benachrichtigungen',
      'Hintergrundaufgaben pausieren',
      'Beenden',
    ])
  })

  it('says so when there is nothing to list, and the entry cannot be chosen', () => {
    const [, , recent] = trayMenuTemplate(
      trayLabels('en'),
      { paused: false, recent: [] },
      handlers(),
    )
    expect(recent!.submenu).toEqual([{ label: 'No notifications', enabled: false }])
  })

  it('lists the notifications with time, title and text, and hands the chosen one over', () => {
    const h = handlers()
    const first = note(2, 'Festplatte fast voll: web-1', '95 % belegt')
    const second = note(1, 'Drift', 'site.yml: web-2')
    const [, , recent] = trayMenuTemplate(
      trayLabels('de'),
      { paused: false, recent: [first, second] },
      h,
    )
    const items = recent!.submenu as Array<{ label: string; click: () => void }>
    expect(items.map((entry) => entry.label)).toEqual([
      '09:05  Festplatte fast voll: web-1: 95 % belegt',
      '09:05  Drift: site.yml: web-2',
    ])
    items[1]!.click()
    expect(h.onNotification).toHaveBeenCalledWith(second)
  })

  it('shows the pause as a checkbox that follows the state and tells the handler', () => {
    const h = handlers()
    const template = trayMenuTemplate(trayLabels('de'), { paused: true, recent: [] }, h)
    const pause = template.find((entry) => entry.type === 'checkbox')!
    expect(pause.checked).toBe(true)
    ;(pause.click as (item: { checked: boolean }) => void)({ checked: false })
    expect(h.onPause).toHaveBeenCalledWith(false)
  })

  it('cuts a long notification to one line', () => {
    const label = notificationLabel(note(1, 'T', `${'x'.repeat(200)}\nsecond line`))
    expect(label.length).toBeLessThanOrEqual(70)
    expect(label.endsWith('…')).toBe(true)
    expect(label).not.toContain('\n')
  })
})
