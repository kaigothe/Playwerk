import { describe, expect, it } from 'vitest'
import { BackgroundScheduler, type Timers } from './scheduler'

/** Timers the test drives by hand. */
function fakeTimers() {
  const intervals = new Map<number, { callback: () => void; ms: number }>()
  let next = 1
  const timers: Timers = {
    setInterval: (callback, ms) => {
      const id = next++
      intervals.set(id, { callback, ms })
      return id
    },
    clearInterval: (handle) => void intervals.delete(handle as number),
  }
  return { timers, intervals, fire: () => [...intervals.values()].forEach((i) => i.callback()) }
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('BackgroundScheduler', () => {
  it('runs a task at its interval once started', async () => {
    const { timers, intervals, fire } = fakeTimers()
    const scheduler = new BackgroundScheduler(timers)
    let runs = 0
    scheduler.register('measure', 300_000, async () => void runs++)
    expect(intervals.size).toBe(0)
    scheduler.start()
    expect([...intervals.values()].map((i) => i.ms)).toEqual([300_000])
    fire()
    await flush()
    expect(runs).toBe(1)
  })

  it('does not start a task again while its last run is still going', async () => {
    const { timers, fire } = fakeTimers()
    const scheduler = new BackgroundScheduler(timers)
    let runs = 0
    let release = () => {}
    scheduler.register('slow', 1000, () => {
      runs++
      return new Promise<void>((resolve) => (release = resolve))
    })
    scheduler.start()
    fire()
    fire()
    fire()
    await flush()
    expect(runs).toBe(1)
    release()
    await flush()
    fire()
    await flush()
    expect(runs).toBe(2)
  })

  it('stops while paused by the user or while the computer sleeps, and continues after both end', async () => {
    const { timers, intervals } = fakeTimers()
    const scheduler = new BackgroundScheduler(timers)
    scheduler.register('t', 1000, async () => undefined)
    scheduler.start()
    expect(intervals.size).toBe(1)
    scheduler.setPaused(true)
    expect(intervals.size).toBe(0)
    scheduler.setAsleep(true)
    scheduler.setPaused(false)
    expect(intervals.size).toBe(0) // still asleep
    scheduler.setAsleep(false)
    expect(intervals.size).toBe(1)
  })

  it('does not run a tick that was already due when the pause began', async () => {
    const { timers, fire } = fakeTimers()
    const scheduler = new BackgroundScheduler(timers)
    let runs = 0
    scheduler.register('t', 1000, async () => void runs++)
    scheduler.start()
    scheduler.setPaused(true)
    fire() // a callback that was already queued
    await flush()
    expect(runs).toBe(0)
  })

  it('reports an error of a task and keeps running it', async () => {
    const { timers, fire } = fakeTimers()
    const seen: string[] = []
    const scheduler = new BackgroundScheduler(timers, (name) => seen.push(name))
    let runs = 0
    scheduler.register('bad', 1000, async () => {
      runs++
      throw new Error('boom')
    })
    scheduler.start()
    fire()
    await flush()
    fire()
    await flush()
    expect(seen).toEqual(['bad', 'bad'])
    expect(runs).toBe(2)
  })

  it('arms a task registered while running, and ends everything on stop', () => {
    const { timers, intervals } = fakeTimers()
    const scheduler = new BackgroundScheduler(timers)
    scheduler.start()
    scheduler.register('late', 1000, async () => undefined)
    expect(intervals.size).toBe(1)
    scheduler.stop()
    expect(intervals.size).toBe(0)
  })

  it('runs a task at once when asked to, only the first time it is armed', async () => {
    const { timers } = fakeTimers()
    const scheduler = new BackgroundScheduler(timers)
    let runs = 0
    scheduler.register('now', 1000, async () => void runs++, { runAtStart: true })
    scheduler.start()
    await flush()
    expect(runs).toBe(1)
    scheduler.setPaused(true)
    scheduler.setPaused(false)
    await flush()
    expect(runs).toBe(1)
  })
})
