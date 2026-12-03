import type { ElectronApplication } from '@playwright/test'

/** RAM budget from docs/ROADMAP.md: at most 1 GB for all app processes, AI included. */
export const MEMORY_LIMIT_MB = 1536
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
