/*
 * Logging for the main process. Every line passes through maskSecrets(), so a value that was
 * registered as secret (vault passwords, SSH passphrases, decrypted values) never reaches a log.
 * Uses the same placeholder as ansible-core's secret masking.
 */

export const REDACTED = '$REDACTED$'

const secrets = new Set<string>()

/** Registers a value that must never appear in logs or error details. */
export function registerSecret(value: string): void {
  const trimmed = value.trim()
  if (trimmed) secrets.add(trimmed)
}

/** Forgets all registered secrets (e.g. after locking the vault). */
export function clearSecrets(): void {
  secrets.clear()
}

/** Replaces every registered secret in `text`; longer secrets first, so overlaps mask fully. */
export function maskSecrets(text: string): string {
  let masked = text
  for (const secret of [...secrets].sort((a, b) => b.length - a.length)) {
    masked = masked.split(secret).join(REDACTED)
  }
  return masked
}

function format(parts: unknown[]): string {
  return maskSecrets(
    parts
      .map((part) => {
        if (part instanceof Error) return part.stack ?? `${part.name}: ${part.message}`
        if (typeof part === 'string') return part
        try {
          return JSON.stringify(part)
        } catch {
          return String(part)
        }
      })
      .join(' '),
  )
}

export interface Logger {
  info: (...parts: unknown[]) => void
  warn: (...parts: unknown[]) => void
  error: (...parts: unknown[]) => void
}

export const log: Logger = {
  info: (...parts) => console.info(format(parts)),
  warn: (...parts) => console.warn(format(parts)),
  error: (...parts) => console.error(format(parts)),
}
