/** Messages between the app and the process that runs the model. */

export type WorkerRequest =
  { id: number; type: 'load'; dir: string } | { id: number; type: 'embed'; texts: string[] }

/** A request as the caller writes it: the id is added when it is sent. */
export type NewRequest = WorkerRequest extends infer R
  ? R extends unknown
    ? Omit<R, 'id'>
    : never
  : never

export type WorkerReply =
  | { id: number; ok: true; dimension?: number; vectors?: Float32Array[] }
  | { id: number; ok: false; error: string }
