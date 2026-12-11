import type { ElectronApplication } from '@playwright/test'

/** RAM budget from docs/ROADMAP.md: at most 1 GB for all app processes, AI included. */
export const MEMORY_LIMIT_MB = 1536
/**
 * Goal for the app in the tray without a window (Kai, 2026-12-07: raised from 200 to 350 MB).
 * A hard check on macOS only, with a margin for measurement noise: on Linux the working set counts
 * shared pages once per process, so the same app measures about 100 MB more there.
 */
export const TRAY_MEMORY_GOAL_MB = 350
export const TRAY_MEMORY_NOISE_MB = 50
/** Above this the tests still pass, but report a warning. */
export const MEMORY_WARN_MB = 600

export interface MemoryReport {
  totalMb: number
  processes: { type: string; name?: string; workingSetMb: number }[]
}

/**
 * Sums the working set of every process of the app (main, renderers, GPU, utilities)
 * via `app.getAppMetrics()`, which reports memory in kilobytes.
 */
export async function measureAppMemory(app: ElectronApplication): Promise<MemoryReport> {
  const metrics = await app.evaluate(({ app: electronApp }) =>
    electronApp.getAppMetrics().map((metric) => ({
      type: metric.type,
      name: metric.name,
      workingSetKb: metric.memory.workingSetSize,
    })),
  )

  const processes = metrics.map(({ type, name, workingSetKb }) => ({
    type,
    ...(name ? { name } : {}),
    workingSetMb: Math.round((workingSetKb / 1024) * 10) / 10,
  }))
  const totalMb = Math.round(processes.reduce((sum, p) => sum + p.workingSetMb, 0))

  return { totalMb, processes }
}

/**
 * The resident memory of the app's process and everything it started (language server, `ansible-*`
 * programs, terminals), in MB, from `ps`. Counts shared pages more than once, so it is for trends
 * over time, not for the budget.
 */
export function processTreeRssMb(rootPid: number, ps: string): number {
  const rows = ps
    .trim()
    .split('\n')
    .map((line) => line.trim().split(/\s+/).map(Number))
    .filter((row) => row.length === 3 && row.every(Number.isFinite))
  const children = new Map<number, number[]>()
  for (const [pid, ppid] of rows) children.set(ppid!, [...(children.get(ppid!) ?? []), pid!])
  const rss = new Map(rows.map(([pid, , kb]) => [pid!, kb!]))
  let totalKb = 0
  const stack = [rootPid]
  while (stack.length > 0) {
    const pid = stack.pop()!
    totalKb += rss.get(pid) ?? 0
    stack.push(...(children.get(pid) ?? []))
  }
  return Math.round(totalKb / 1024)
}
