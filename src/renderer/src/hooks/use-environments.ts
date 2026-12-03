import { useEffect, useMemo } from 'react'
import { resolveEnvironments, type HostEnvironment } from '@shared/environments'
import type { InventoryModel } from '@shared/inventory'
import type { ProjectEnvironment } from '@shared/project'
import { useInventoryStore } from '@renderer/stores/inventory-store'
import { useProjectStore } from '@renderer/stores/project-store'

const none: ProjectEnvironment[] = []

/** The environments of the open project (from `.playwerk/project.json`). */
export function useProjectEnvironments(): ProjectEnvironment[] {
  return useProjectStore((state) =>
    state.project?.config?.status === 'ok' ? state.project.config.config.environments : none,
  )
}

/** The inventory that was read last, if it was read well. */
export function useInventoryModel(): InventoryModel | undefined {
  return useInventoryStore((state) =>
    state.result?.status === 'ok' ? state.result.model : undefined,
  )
}

/** Which environment every host is in; empty until the inventory has been read. */
export function useHostEnvironments(): Record<string, HostEnvironment> {
  const environments = useProjectEnvironments()
  const model = useInventoryModel()
  return useMemo(
    () => (model && environments.length > 0 ? resolveEnvironments(model, environments) : {}),
    [model, environments],
  )
}

/**
 * Colours need the inventory, also in areas that do not show it: when the project has
 * environments, the inventory is read once the project is open.
 */
export function useInventoryForEnvironments(): void {
  const path = useProjectStore((state) => state.project?.path)
  const environments = useProjectEnvironments()
  const wanted = path !== undefined && environments.length > 0
  useEffect(() => {
    if (!wanted || !path) return
    const store = useInventoryStore.getState()
    store.begin(path)
    if (!store.result && !store.loading) void store.init()
  }, [wanted, path])
}
