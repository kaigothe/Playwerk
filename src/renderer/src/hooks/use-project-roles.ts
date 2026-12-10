import { useEffect, useState } from 'react'
import { unwrap } from '@renderer/lib/ipc'
import { useProjectStore } from '@renderer/stores/project-store'

/** The names of the roles of the project: the folders in `roles/`. */
export function useProjectRoles(): string[] {
  const path = useProjectStore((state) => state.project?.path)
  const [roles, setRoles] = useState<string[]>([])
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
  }, [path])
  return roles
}
