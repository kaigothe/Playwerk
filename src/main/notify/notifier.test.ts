import { describe, expect, it, vi } from 'vitest'
import type { AppNotification } from '@shared/notification'
import { Notifier } from './notifier'

function setup(focused = false) {
  const shown: AppNotification[] = []
  const clicks: Array<() => void> = []
  let now = 1000
  const notifier = new Notifier({
    show: (n, activate) => {
      shown.push(n)
      clicks.push(activate)
    },
    focused: () => focused,
    now: () => now++,
  })
  return { notifier, shown, clicks }
}

describe('the notifier', () => {
  it('shows a notification and keeps the last five, newest first', () => {
    const { notifier, shown } = setup()
    for (let i = 1; i <= 7; i++) notifier.notify({ title: `T${i}`, body: `b${i}` })
    expect(shown).toHaveLength(7)
    expect(notifier.recent().map((n) => n.title)).toEqual(['T7', 'T6', 'T5', 'T4', 'T3'])
    expect(notifier.recent(2).map((n) => n.title)).toEqual(['T7', 'T6'])
  })

  it('keeps a notice that is only for unfocused windows away while somebody looks', () => {
    const { notifier, shown } = setup(true)
    notifier.notify({ title: 'Run done', body: '', onlyUnfocused: true })
    notifier.notify({ title: 'Disk', body: '' })
    expect(shown.map((n) => n.title)).toEqual(['Disk'])
    expect(notifier.recent().map((n) => n.title)).toEqual(['Disk'])
  })

  it('tells the listeners of the menu after every notification', () => {
    const { notifier } = setup()
    const seen: string[][] = []
    const off = notifier.onChange((items) => seen.push(items.map((n) => n.title)))
    notifier.notify({ title: 'A', body: '' })
    notifier.notify({ title: 'B', body: '' })
    off()
    notifier.notify({ title: 'C', body: '' })
    expect(seen).toEqual([['A'], ['B', 'A']])
  })

  it('takes the window forward and to the place when a notification is chosen', () => {
    const { notifier } = setup()
    const forward = vi.fn()
    notifier.setBringForward(forward)
    const go = vi.fn()
    notifier.onNavigate(go)
    notifier.notify({ title: 'Drift', body: 'web-1', target: { section: 'run', tab: 'drift' } })
    notifier.activate(notifier.recent()[0]!)
    expect(forward).toHaveBeenCalledTimes(1)
    expect(go).toHaveBeenCalledWith({ section: 'run', tab: 'drift' })
  })

  it('brings the window forward for a notification without a place, and goes nowhere', () => {
    const { notifier } = setup()
    const forward = vi.fn()
    notifier.setBringForward(forward)
    const go = vi.fn()
    notifier.onNavigate(go)
    notifier.notify({ title: 'Plain', body: '' })
    notifier.activate(notifier.recent()[0]!)
    expect(forward).toHaveBeenCalled()
    expect(go).not.toHaveBeenCalled()
  })

  it('hands the place to a window that opens only after the click', () => {
    const { notifier, clicks } = setup()
    notifier.notify({ title: 'Disk', body: '', target: { section: 'inventory', host: 'web-1' } })
    // The click on the system notification, before any window listens:
    clicks[0]!()
    const go = vi.fn()
    notifier.onNavigate(go)
    expect(go).toHaveBeenCalledWith({ section: 'inventory', host: 'web-1' })
    // Only once.
    const second = vi.fn()
    notifier.onNavigate(second)
    expect(second).not.toHaveBeenCalled()
  })
})
