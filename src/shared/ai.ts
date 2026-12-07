/** The AI search as the window sees it. */

export type AiWorkerStatus = { worker: 'stopped' | 'starting' | 'ready'; pid?: number }

export type AiSelfTest =
  | { status: 'ok'; dimension: number; ms: number; pid: number | undefined }
  /** The model is not (completely) downloaded. */
  | { status: 'no-model' }
  | { status: 'failed'; message: string }
