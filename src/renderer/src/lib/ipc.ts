import type { IpcError, IpcErrorCode, IpcResult } from '@shared/ipc/contract'

/** Thrown by `unwrap` when an IPC call failed; carries the error code for translated messages. */
export class IpcCallError extends Error {
  readonly code: IpcErrorCode

  constructor(error: IpcError) {
    super(error.message)
    this.name = 'IpcCallError'
    this.code = error.code
  }
}

/** Returns the value of a successful IPC result, or throws an IpcCallError. */
export async function unwrap<T>(result: Promise<IpcResult<T>> | IpcResult<T>): Promise<T> {
  const settled = await result
  if (!settled.ok) throw new IpcCallError(settled.error)
  return settled.value
}

/** i18n key of the user-facing text for an error code. */
export function errorMessageKey(code: IpcErrorCode) {
  return `errors.${code}` as const
}
