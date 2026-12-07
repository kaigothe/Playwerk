/** The AI search as the window sees it. */

export type AiWorkerStatus = { worker: 'stopped' | 'starting' | 'ready'; pid?: number }

export type AiSelfTest =
  | { status: 'ok'; dimension: number; ms: number; pid: number | undefined }
  /** The model is not (completely) downloaded. */
  | { status: 'no-model' }
  | { status: 'failed'; message: string }

/** The model on disk and its download (the settings and the module explorer show it). */
export type AiModelStatus = {
  state: 'absent' | 'partial' | 'downloading' | 'ready' | 'failed'
  doneBytes: number
  totalBytes: number
  /** Where the model is kept. */
  dir: string
  /** Why the last download failed. */
  error?: 'network' | 'http' | 'checksum' | 'size' | 'disk'
  message?: string
}
