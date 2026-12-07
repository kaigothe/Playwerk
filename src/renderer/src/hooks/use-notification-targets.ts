import { useEffect } from 'react'
import type { NotificationTarget } from '@shared/notification'
import { useInventoryStore } from '@renderer/stores/inventory-store'
import { useNavigationStore } from '@renderer/stores/navigation-store'

/** Takes the window to the place a chosen notification is about. */
export function goTo(target: NotificationTarget): void {
  const navigation = useNavigationStore.getState()
  if (target.section === 'run') {
    navigation.setRunTab(target.tab)
    navigation.setSection('run')
  } else {
    useInventoryStore.getState().select({ kind: 'host', name: target.host })
    navigation.setSection('inventory')
  }
}

/** Follows where the main process asks the window to go (a notification was chosen in the tray menu). */
export function useNotificationTargets(): void {
  useEffect(() => {
    return window.playwerk.app.navigation(undefined, {
      onData: goTo,
      onError: (error) => console.error('The navigation stream stopped', error),
    })
  }, [])
}
