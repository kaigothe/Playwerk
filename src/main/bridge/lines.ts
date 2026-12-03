/** Splits chunks of text into lines. Call `end()` to flush a last line without newline. */
export function createLineSplitter(onLine: (line: string) => void) {
  let pending = ''
  return {
    push(chunk: string): void {
      pending += chunk
      const lines = pending.split('\n')
      pending = lines.pop() ?? ''
      for (const line of lines) if (line !== '') onLine(line.replace(/\r$/, ''))
    },
    end(): void {
      if (pending !== '') onLine(pending.replace(/\r$/, ''))
      pending = ''
    },
  }
}
