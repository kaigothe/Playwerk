import { useMemo } from 'react'
import { environmentStyle, hostsOfPattern } from '@shared/environments'
import { cn } from '@renderer/lib/utils'
import { useHostEnvironments, useInventoryModel } from '@renderer/hooks/use-environments'
import { useInventoryStore } from '@renderer/stores/inventory-store'
import { useNavigationStore } from '@renderer/stores/navigation-store'
import { useRunStore } from '@renderer/stores/run-store'

/**
 * A frame around the whole window, as long as work is aimed at servers that are protected: the
 * host or group selected in the inventory, or the limit of the run being prepared or shown. It is
 * the colour of the protected environment, so that nobody works on production without noticing.
 */
export function EnvironmentFrame() {
  const section = useNavigationStore((state) => state.section)
  const selection = useInventoryStore((state) => state.selection)
  const runLimit = useRunStore((state) => (state.run ? state.run.options.limit : state.draftLimit))
  const model = useInventoryModel()
  const resolution = useHostEnvironments()

  const color = useMemo(() => {
    if (!model) return undefined
    const pattern =
      section === 'inventory' ? selection?.name : section === 'run' ? runLimit || 'all' : undefined
    if (!pattern) return undefined
    const hosts =
      section === 'inventory' && selection?.kind === 'host'
        ? [selection.name]
        : hostsOfPattern(model, pattern)
    const protectedEnv = hosts
      .map((host) => resolution[host]?.environment)
      .find((environment) => environment?.protection === 'high')
    return protectedEnv?.color
  }, [model, resolution, section, selection, runLimit])

  if (!color) return null
  return (
    <div
      className={cn(
        'pointer-events-none fixed inset-0 z-[60] border-4',
        environmentStyle[color].frame,
      )}
      data-testid="environment-frame"
      data-color={color}
      aria-hidden
    />
  )
}
