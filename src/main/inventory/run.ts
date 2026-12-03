/**
 * Runs `work` with the arguments and environment of a vault session (when a vault is unlocked)
 * and closes the session afterwards, however `work` ends.
 */
export async function runAnsibleWithVaultArgs<T>(
  session: () => Promise<
    { args: string[]; env: Record<string, string>; close: () => Promise<void> } | undefined
  >,
  work: (extra: { args: string[]; env: Record<string, string> }) => Promise<T>,
): Promise<T> {
  const opened = await session()
  try {
    return await work({ args: opened?.args ?? [], env: opened?.env ?? {} })
  } finally {
    await opened?.close()
  }
}
