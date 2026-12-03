import { describe, expect, it } from 'vitest'
import { contractEntries, ipcContract } from './contract'

describe('ipcContract', () => {
  it('uses unique, namespaced channel names', () => {
    const channels = contractEntries().map((entry) => entry.channel)
    expect(new Set(channels).size).toBe(channels.length)
    for (const channel of channels) expect(channel).toMatch(/^playwerk:[a-z]+\.[a-zA-Z]+$/)
  })

  it('lists every entry of the contract', () => {
    const declared = Object.values(ipcContract).flatMap((area) => Object.keys(area))
    expect(contractEntries()).toHaveLength(declared.length)
  })

  it('accepts only https URLs for openExternal', () => {
    const schema = ipcContract.shell.openExternal.input
    expect(schema.safeParse({ url: 'https://docs.ansible.com/' }).success).toBe(true)
    expect(schema.safeParse({ url: 'http://docs.ansible.com/' }).success).toBe(false)
    expect(schema.safeParse({ url: 'file:///etc/passwd' }).success).toBe(false)
    expect(schema.safeParse({ url: 'javascript:alert(1)' }).success).toBe(false)
  })

  it('limits the diagnostics ticker', () => {
    const schema = ipcContract.diagnostics.ticker.input
    expect(schema.safeParse({ count: 3, intervalMs: 10 }).success).toBe(true)
    expect(schema.safeParse({ count: 1000, intervalMs: 10 }).success).toBe(false)
    expect(schema.safeParse({ count: 3, intervalMs: 1.5 }).success).toBe(false)
  })
})
