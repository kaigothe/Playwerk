import {
  analyzeDrift,
  checkKey,
  hasRealDrift,
  type DriftAnalysis,
  type DriftCheckResult,
  type DriftCheckState,
  type DriftSkipReason,
  type DriftState,
} from '@shared/drift'
import type { RunRecord } from '@shared/history'
import { DRIFT_INTERVAL_DEFAULT_MINUTES, type DriftCheck, type DriftConfig } from '@shared/project'
import type { RunEvent, RunOptions } from '@shared/run'
import type { HistoryService } from '../history/service'

/*
 * Drift detection: at an interval, the playbooks the project names are run in check mode
 * (`--check --diff`) on the chosen servers; what would change there has drifted away from the
 * repository. The runs are kept in the run history as kind "drift". Nothing is ever changed on a
 * server by a check, and a check never asks for a password: with a locked vault it is skipped
 * and the window says so.
 */

/** How often the schedule looks whether a check is due. */
export const DRIFT_TICK_MS = 15 * 60_000

export interface DriftProject {
  path: string
  config: DriftConfig | undefined
}

export interface DriftDeps {
  project: () => Promise<DriftProject | undefined>
  /** Runs a playbook; `busy`: another run is going; `failed`: it could not be started. */
  run: (options: RunOptions) => Promise<RunEvent[] | 'busy' | 'no-ansible' | 'failed'>
  /** The project needs a vault that is not unlocked. */
  vaultLocked: () => Promise<boolean>
  history: Pick<HistoryService, 'list' | 'detail'>
  notify: (summary: { title: string; body: string }) => void
  now?: () => number
}

interface Skip {
  at: number
  reason: DriftSkipReason
}

export class DriftService {
  private readonly skips = new Map<string, Skip>()
  private readonly running = new Set<string>()
  /** Checks of a batch that have not run yet; they show as running too. */
  private readonly queued = new Set<string>()
  private readonly analyses = new Map<number, DriftAnalysis>()
  private batch: Promise<void> | undefined

  private pausedProbe: () => boolean = () => false

  constructor(private readonly deps: DriftDeps) {}

  /** Tells the service whether the schedule is paused (tray menu) or the computer sleeps. */
  setPausedProbe(probe: () => boolean): void {
    this.pausedProbe = probe
  }

  private now() {
    return this.deps.now?.() ?? Date.now()
  }

  private options(check: DriftCheck): RunOptions {
    return {
      playbook: check.playbook,
      source: check.inventory,
      limit: check.limit,
      tags: [],
      skipTags: [],
      mode: 'check',
      diff: true,
      become: false,
      extraVars: {},
      verbosity: 0,
    }
  }

  /** The latest run of a check, from the history. */
  private async latest(
    check: DriftCheck,
    before?: number,
  ): Promise<{ record: RunRecord; analysis: DriftAnalysis } | undefined> {
    const { runs } = await this.deps.history.list({
      kind: 'drift',
      playbook: check.playbook,
      limit: 50,
    })
    const record = runs.find(
      (run) =>
        run.limit === check.limit &&
        run.inventory === check.inventory &&
        run.outcome !== 'running' &&
        (before === undefined || run.id < before),
    )
    if (!record) return undefined
    let analysis = this.analyses.get(record.id)
    if (!analysis) {
      const detail = await this.deps.history.detail(record.id)
      if (detail.status !== 'ok') return undefined
      analysis = analyzeDrift(detail.events)
      this.analyses.set(record.id, analysis)
    }
    return { record, analysis }
  }

  private skipOf(project: DriftProject, check: DriftCheck): Skip | undefined {
    return this.skips.get(`${project.path}\u0000${checkKey(check)}`)
  }

  async state(): Promise<DriftState> {
    const project = await this.deps.project()
    const config = project?.config
    if (!project || !config) {
      return {
        checks: [],
        intervalMinutes: DRIFT_INTERVAL_DEFAULT_MINUTES,
        open: !this.pausedProbe(),
      }
    }
    const interval = config.intervalMinutes * 60_000
    const checks: DriftCheckState[] = []
    for (const check of config.checks) {
      const last = await this.latest(check)
      const skip = this.skipOf(project, check)
      const skipNewer = skip !== undefined && skip.at > (last?.record.finished ?? 0)
      const at = skipNewer ? skip.at : (last?.record.finished ?? last?.record.started)
      let status: DriftCheckState['status'] = 'never'
      if (skipNewer) status = 'skipped'
      else if (last) {
        const failed =
          last.record.outcome === 'aborted' ||
          last.analysis.failed.length > 0 ||
          last.record.outcome === 'failed' ||
          last.record.outcome === 'unreachable'
        status = hasRealDrift(last.analysis) ? 'drift' : failed ? 'failed' : 'ok'
      }
      checks.push({
        check,
        status,
        at,
        runId: skipNewer ? undefined : last?.record.id,
        analysis: skipNewer ? undefined : last?.analysis,
        skipped: skipNewer ? skip.reason : undefined,
        running: this.running.has(checkKey(check)) || this.queued.has(checkKey(check)),
        onlyAlwaysChanged:
          !skipNewer &&
          last !== undefined &&
          last.analysis.hosts.length > 0 &&
          !hasRealDrift(last.analysis),
        // Overdue checks run at the next look of the schedule.
        nextAt: at === undefined ? undefined : Math.max(at + interval, this.now()),
      })
    }
    return { checks, intervalMinutes: config.intervalMinutes, open: !this.pausedProbe() }
  }

  /** Runs one check now. Hosts newly drifted since the check before are announced when `scheduled`. */
  async runCheck(
    project: DriftProject,
    check: DriftCheck,
    scheduled: boolean,
  ): Promise<DriftCheckResult['status'] | 'done' | 'skipped'> {
    const key = checkKey(check)
    if (this.running.has(key)) return 'busy'
    this.running.add(key)
    const skipKey = `${project.path}\u0000${key}`
    try {
      if (await this.deps.vaultLocked()) {
        this.skips.set(skipKey, { at: this.now(), reason: 'vault-locked' })
        return 'skipped'
      }
      const before = await this.latest(check)
      const events = await this.deps.run(this.options(check))
      if (typeof events === 'string') {
        this.skips.set(skipKey, {
          at: this.now(),
          reason: events === 'busy' ? 'busy' : events === 'no-ansible' ? 'no-ansible' : 'failed',
        })
        return 'skipped'
      }
      this.skips.delete(skipKey)
      if (scheduled) {
        const after = analyzeDrift(events)
        const known = new Set(
          before
            ? before.analysis.hosts
                .filter((host) => host.tasks.some((task) => !task.alwaysChanged))
                .map((host) => host.host)
            : [],
        )
        const fresh = after.hosts
          .filter((host) => host.tasks.some((task) => !task.alwaysChanged))
          .map((host) => host.host)
          .filter((host) => !known.has(host))
        if (fresh.length > 0)
          this.deps.notify({
            title: 'Playwerk: drift',
            body: `${check.playbook}: ${fresh.slice(0, 5).join(', ')}${fresh.length > 5 ? ' …' : ''}`,
          })
      }
      return 'done'
    } finally {
      this.running.delete(key)
    }
  }

  /** Starts the checks (all, or one) in the background; the answer comes at once. */
  async checkNow(index?: number): Promise<DriftCheckResult> {
    const project = await this.deps.project()
    const checks = project?.config?.checks ?? []
    if (!project || checks.length === 0) return { status: 'no-checks' }
    const chosen = index === undefined ? checks : checks.slice(index, index + 1)
    if (chosen.length === 0) return { status: 'no-checks' }
    if (this.batch) return { status: 'busy' }
    if (await this.deps.vaultLocked()) {
      for (const check of chosen)
        this.skips.set(`${project.path}\u0000${checkKey(check)}`, {
          at: this.now(),
          reason: 'vault-locked',
        })
      return { status: 'vault-locked' }
    }
    for (const check of chosen) this.queued.add(checkKey(check))
    this.batch = (async () => {
      try {
        for (const check of chosen) await this.runCheck(project, check, false)
      } finally {
        this.queued.clear()
        this.batch = undefined
      }
    })().catch(() => undefined)
    return { status: 'started' }
  }

  /** Resolves when the checks started by `checkNow` are done (tests). */
  async idle(): Promise<void> {
    await this.batch
  }

  /** The schedule's task: runs the checks that are due, one after the other. */
  async tick(): Promise<void> {
    if (this.batch) return
    const project = await this.deps.project()
    const config = project?.config
    if (!project || !config) return
    const interval = config.intervalMinutes * 60_000
    for (const check of config.checks) {
      const last = await this.latest(check)
      const skip = this.skipOf(project, check)
      const lastAt = Math.max(last?.record.finished ?? last?.record.started ?? 0, skip?.at ?? 0)
      // A skipped check (locked vault, another run going) is tried again at the next look.
      const retry = skip !== undefined && skip.at >= (last?.record.finished ?? 0)
      if (lastAt !== 0 && !retry && this.now() - lastAt < interval) continue
      await this.runCheck(project, check, true)
    }
  }
}
