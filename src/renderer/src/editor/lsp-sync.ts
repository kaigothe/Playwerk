import { unwrap } from '@renderer/lib/ipc'

/*
 * Keeps the language server informed about the files that are open in the editor: it is told
 * when a file is opened, changed and closed. The text of a change goes after a short pause, so
 * typing does not send a message per keystroke; what the server answers for an older text is
 * of no use, and a newer version number makes the main process drop it.
 */

const CHANGE_DELAY_MS = 250

function report(action: string, error: unknown): void {
  // The server is a help; a failure to tell it something must not disturb editing.
  console.warn(`Language server: could not ${action}`, error)
}

/** When the last text of a file went to the server. */
const sentAt = new Map<string, number>()

const pending = new Map<string, { timer: ReturnType<typeof setTimeout>; send: () => void }>()

export function documentOpened(path: string, text: string, version: number): void {
  flush(path)
  void unwrap(window.playwerk.lsp.openDocument({ path, text, version })).catch((e: unknown) =>
    report('open', e),
  )
}

/** Sends the text after a pause; `read` is called then, so it gets the text as it is by then. */
export function documentChanged(
  path: string,
  read: () => { text: string; version: number } | undefined,
): void {
  const waiting = pending.get(path)
  if (waiting) clearTimeout(waiting.timer)
  const send = () => {
    pending.delete(path)
    const current = read()
    if (!current) return
    sentAt.set(path, Date.now())
    void unwrap(window.playwerk.lsp.changeDocument({ path, ...current })).catch((e: unknown) =>
      report('send a change', e),
    )
  }
  pending.set(path, { timer: setTimeout(send, CHANGE_DELAY_MS), send })
}

/**
 * Whether the server has answered for the text as it is now: nothing waits to be sent, and it
 * reported its findings (`answeredAt`, when the last report for the file came) after the last
 * change went to it, or `maxWaitMs` have passed without an answer. Auto save that leaves out files
 * with errors waits for this, so that it does not save in the moment before the server reports.
 */
export function serverHasCaughtUp(
  path: string,
  answeredAt: number | undefined,
  maxWaitMs: number,
): boolean {
  if (pending.has(path)) return false
  const sent = sentAt.get(path)
  if (sent === undefined) return true
  return (answeredAt !== undefined && answeredAt >= sent) || Date.now() - sent >= maxWaitMs
}

/** Sends a waiting change at once (before a hover or completion asks about the text). */
export function flush(path: string): void {
  const waiting = pending.get(path)
  if (!waiting) return
  clearTimeout(waiting.timer)
  waiting.send()
}

/** The file was written: the server checks the saved file (after the text it was written from). */
export function documentSaved(path: string): void {
  flush(path)
  void unwrap(window.playwerk.lsp.saveDocument({ path })).catch((e: unknown) => report('save', e))
}

export function documentClosed(path: string): void {
  const waiting = pending.get(path)
  if (waiting) clearTimeout(waiting.timer)
  pending.delete(path)
  void unwrap(window.playwerk.lsp.closeDocument({ path })).catch((e: unknown) => report('close', e))
}
