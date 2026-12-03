import { afterEach, describe, expect, expectTypeOf, it, vi } from 'vitest'
import { z } from 'zod'
import type { IpcResult } from '@shared/ipc/contract'
import { clearSecrets, registerSecret, type Logger } from '../log'
import { IpcFailure } from './failure'
import { createProcedureHandler } from './procedure'

function fakeLogger(): Logger & { lines: string[] } {
  const lines: string[] = []
  const write = (...parts: unknown[]) => {
    lines.push(parts.map(String).join(' '))
  }
  return { lines, info: write, warn: write, error: write }
}

const schema = z.object({ name: z.string().min(1), count: z.int().min(0) })

describe('createProcedureHandler', () => {
  afterEach(() => clearSecrets())

  it('passes valid input to the implementation, typed', async () => {
    const impl = vi.fn((input: z.output<typeof schema>) => `${input.name}:${input.count}`)
    const handler = createProcedureHandler('test.greet', schema, impl, fakeLogger())

    const result = await handler({ name: 'web', count: 2 })

    expect(result).toEqual({ ok: true, value: 'web:2' })
    expectTypeOf(result).toEqualTypeOf<IpcResult<string>>()
  })

  it.each([
    ['a wrong type', { name: 'web', count: 'two' }],
    ['a missing field', { name: 'web' }],
    ['a value out of range', { name: 'web', count: -1 }],
    ['no object at all', 'drop table'],
    ['undefined', undefined],
  ])('rejects %s without calling the implementation', async (_label, input) => {
    const impl = vi.fn()
    const handler = createProcedureHandler('test.greet', schema, impl, fakeLogger())

    const result = await handler(input)

    expect(result.ok).toBe(false)
    expect(!result.ok && result.error.code).toBe('invalid-input')
    expect(impl).not.toHaveBeenCalled()
  })

  it('strips unknown fields before calling the implementation', async () => {
    const impl = vi.fn((input: z.output<typeof schema>) => input)
    const handler = createProcedureHandler('test.greet', schema, impl, fakeLogger())

    const result = await handler({ name: 'web', count: 1, isAdmin: true })

    expect(result).toEqual({ ok: true, value: { name: 'web', count: 1 } })
  })

  it('answers with the code of an IpcFailure', async () => {
    const handler = createProcedureHandler(
      'test.find',
      z.undefined(),
      () => {
        throw new IpcFailure('not-found', 'No such host')
      },
      fakeLogger(),
    )

    expect(await handler(undefined)).toEqual({
      ok: false,
      error: { code: 'not-found', message: 'No such host' },
    })
  })

  it('hides unexpected errors from the renderer but logs them, masked', async () => {
    registerSecret('vault-pass')
    const logger = fakeLogger()
    const handler = createProcedureHandler(
      'test.crash',
      z.undefined(),
      () => {
        throw new Error('decrypt failed with vault-pass')
      },
      logger,
    )

    const result = await handler(undefined)

    expect(result.ok).toBe(false)
    expect(!result.ok && result.error.code).toBe('internal')
    expect(JSON.stringify(result)).not.toContain('vault-pass')
    expect(logger.lines.join('\n')).toContain('test.crash failed')
  })

  it('masks secrets in IpcFailure messages', async () => {
    registerSecret('vault-pass')
    const handler = createProcedureHandler(
      'test.fail',
      z.undefined(),
      () => {
        throw new IpcFailure('forbidden', 'wrong password vault-pass')
      },
      fakeLogger(),
    )

    expect(JSON.stringify(await handler(undefined))).not.toContain('vault-pass')
  })
})
