import type { z } from 'zod'
import type { IpcResult } from '@shared/ipc/contract'
import { log as defaultLog, type Logger } from '../log'
import { IpcFailure, toIpcError } from './failure'

/** Short, secret-free description of why an input was rejected. */
export function describeInvalidInput(error: z.ZodError): string {
  return error.issues
    .map((issue) => `${issue.path.length ? issue.path.join('.') : 'input'}: ${issue.message}`)
    .join('; ')
}

/**
 * Wraps an implementation so that it validates its input and never throws:
 * the result is always an IpcResult. Independent of Electron, so it can be unit-tested.
 */
export function createProcedureHandler<I extends z.ZodType, O>(
  channel: string,
  schema: I,
  implementation: (input: z.output<I>) => O | Promise<O>,
  logger: Logger = defaultLog,
): (rawInput: unknown) => Promise<IpcResult<O>> {
  return async (rawInput) => {
    const parsed = schema.safeParse(rawInput)
    if (!parsed.success) {
      const message = describeInvalidInput(parsed.error)
      logger.warn(`IPC ${channel}: rejected input:`, message)
      return { ok: false, error: { code: 'invalid-input', message } }
    }

    try {
      return { ok: true, value: await implementation(parsed.data) }
    } catch (error) {
      if (!(error instanceof IpcFailure)) logger.error(`IPC ${channel} failed:`, error)
      return { ok: false, error: toIpcError(error) }
    }
  }
}
