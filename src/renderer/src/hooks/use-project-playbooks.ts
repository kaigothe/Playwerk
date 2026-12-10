import { useEffect, useState } from 'react'
import { unwrap } from '@renderer/lib/ipc'
import { useProjectStore } from '@renderer/stores/project-store'

/** Playbooks of the project: at the top and in `playbooks/`, as the explorer shows them. */
/** `reload` changes when the list must be read again (a playbook was just created). */
export function useProjectPlaybooks(reload = 0): string[] {
  const path = useProjectStore((state) => state.project?.path)
  const [playbooks, setPlaybooks] = useState<string[]>([])
  useEffect(() => {
    if (!path) return
    let current = true
    void Promise.all(
      ['', 'playbooks'].map((dir) =>
        unwrap(window.playwerk.workspace.list({ dir })).then(
          (listing) =>
            listing.entries.filter((entry) => entry.kind === 'playbook').map((entry) => entry.path),
          () => [] as string[],
        ),
      ),
    ).then((lists) => current && setPlaybooks([...new Set(lists.flat())].sort()))
    return () => {
      current = false
    }
  }, [path, reload])
  return playbooks
}
