import { useEffect, useState } from 'react'
import { unwrap } from '@renderer/lib/ipc'
import { useExplorerStore } from '@renderer/stores/explorer-store'
import { useProjectStore } from '@renderer/stores/project-store'

/** The names of the roles of the project: the folders in `roles/`. */
export function useProjectRoles(): string[] {
  const path = useProjectStore((state) => state.project?.path)
  const [roles, setRoles] = useState<string[]>([])
  // The tree is reloaded after every change in the project (a new role, a deleted one): read again then.
  const listings = useExplorerStore((state) => state.listings)
  useEffect(() => {
    if (!path) return
    let current = true
    void unwrap(window.playwerk.workspace.list({ dir: 'roles' })).then(
      (listing) =>
        current &&
        setRoles(
          listing.entries
            .filter((entry) => entry.isDirectory)
            .map((entry) => entry.name)
            .sort(),
        ),
      () => current && setRoles([]),
    )
    return () => {
      current = false
    }
  }, [path, listings])
  return roles
}
