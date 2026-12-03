import { useTranslation } from 'react-i18next'
import { environmentOfHost, hostsOfPattern } from '@shared/environments'
import type { RunOptions } from '@shared/run'
import { useInventoryModel, useProjectEnvironments } from '@renderer/hooks/use-environments'
import { unwrap } from '@renderer/lib/ipc'
import { runKey } from '@renderer/stores/run-model'
import { useRunStore, type PendingRun } from '@renderer/stores/run-store'

/**
 * How a run is started. A check starts at once. A real run first finds out which hosts it would
 * touch (`--list-hosts`, which counts `--limit` and the `hosts:` of each play); if it reaches a
 * protected environment, the confirmation dialog stands in between and cannot be turned off.
 * Otherwise the usual question is asked.
 */
export function useRunRequest(): (options: RunOptions) => Promise<void> {
  const { t } = useTranslation()
  const environments = useProjectEnvironments()
  const knownModel = useInventoryModel()
  const start = useRunStore((state) => state.start)
  const setPending = useRunStore((state) => state.setPending)

  return async (options) => {
    if (options.mode === 'check') {
      start(options)
      return
    }
    // The hosts: what Ansible says; if it says nothing (a failure, a vault that is still locked), the
    // inventory's own answer for the limit, which can only be too many hosts, never too few.
    // The inventory as the run sees it: the one already read, or the one of the run's options.
    const model =
      knownModel ??
      (options.source
        ? await unwrap(window.playwerk.inventory.load({ source: options.source })).then(
            (result) => (result.status === 'ok' ? result.model : undefined),
            () => undefined,
          )
        : undefined)
    const listed = await unwrap(window.playwerk.run.listHosts(options)).catch(() => undefined)
    const fromInventory = model ? hostsOfPattern(model, options.limit) : []
    const hosts = listed?.status === 'ok' && listed.hosts.length > 0 ? listed.hosts : fromInventory

    const groups = new Map<string, PendingRun['byEnvironment'][number]>()
    for (const host of hosts) {
      const found = model
        ? environmentOfHost(model, host, environments)
        : { environment: undefined, conflicts: [] }
      const environment = found.environment
      // A host in two environments is protected if either of them is: the strictest one counts.
      const strictest = found.conflicts.find((entry) => entry.protection === 'high') ?? environment
      const name =
        environment?.name ??
        (found.conflicts.length > 0 ? found.conflicts.map((e) => e.name).join(' + ') : '')
      const entry = groups.get(name) ?? {
        name,
        color: environment?.color ?? strictest?.color,
        protection: environment?.protection ?? strictest?.protection,
        hosts: [],
      }
      if (strictest?.protection === 'high') entry.protection = 'high'
      entry.hosts.push(host)
      groups.set(name, entry)
    }
    const byEnvironment = [...groups.values()]
    const mustType = [
      ...new Set(
        hosts.flatMap((host) => {
          if (!model) return []
          const found = environmentOfHost(model, host, environments)
          return [found.environment, ...found.conflicts]
            .filter((entry) => entry?.protection === 'high')
            .map((entry) => entry!.name)
        }),
      ),
    ]

    if (mustType.length === 0) {
      if (window.confirm(t('run.form.confirmRun', { playbook: options.playbook }))) start(options)
      return
    }

    const check = useRunStore.getState().lastCheck
    const matching = check && check.key === runKey(options) ? check : undefined
    let stale = false
    if (matching?.fingerprint) {
      const now = await unwrap(window.playwerk.run.fingerprint()).catch(() => undefined)
      stale = now !== undefined && now.value !== matching.fingerprint
    }
    setPending({ options, hosts, byEnvironment, mustType, check: matching, stale })
  }
}
