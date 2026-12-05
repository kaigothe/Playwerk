export { classifyFailure } from '@shared/failure'

/** Ansible's message without the noise in front ("Task failed: ") and cut to a length the window can show. */
export function tidyMessage(message: string): string {
  return message
    .replace(/^Task failed:\s*/i, '')
    .trim()
    .slice(0, 2000)
}
