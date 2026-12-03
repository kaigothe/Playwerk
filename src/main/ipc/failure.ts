import type { IpcError, IpcErrorCode } from '@shared/ipc/contract'
import { maskSecrets } from '../log'

/**
 * Throw this from an IPC implementation to answer with a specific error code.
 * Any other exception becomes `internal`, and its details stay in the log.
 */
export class IpcFailure extends Error {
  readonly code: IpcErrorCode

  constructor(code: IpcErrorCode, message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'IpcFailure'
    this.code = code
  }
}

/** Turns anything thrown into an IpcError that is safe to send to the renderer. */
export function toIpcError(error: unknown): IpcError {
  if (error instanceof IpcFailure) {
    return { code: error.code, message: maskSecrets(error.message) }
  }
  return { code: 'internal', message: 'Internal error; see the log for details.' }
}
