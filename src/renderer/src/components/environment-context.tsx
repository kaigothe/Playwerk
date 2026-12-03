import { useState, type ReactNode } from 'react'
import { needsInstall } from '@shared/bridge/environment'
import { InstallDialog } from '@renderer/components/install-dialog'
import { useAppInfo } from '@renderer/hooks/use-app-info'
import { useEnvironment } from '@renderer/hooks/use-environment'
import { EnvironmentContext } from '@renderer/hooks/use-environment-context'

/**
 * Checks the Ansible installation once for the whole app and owns the install/repair dialog.
 * The dialog opens by itself when required tools are missing or broken, until the user closes
 * it once; the "Umgebung" view and the status bar read the same result.
 */
export function EnvironmentProvider({ children }: { children: ReactNode }) {
  const appInfo = useAppInfo()
  const environment = useEnvironment()
  const [requested, setRequested] = useState<'install' | 'repair'>()
  const [promptDismissed, setPromptDismissed] = useState(false)

  const report = environment.state.status === 'ready' ? environment.state.report : undefined
  const toolsNeedHelp = report !== undefined && !report.ready
  const autoMode = report && needsInstall(report) ? 'install' : 'repair'
  const open =
    requested !== undefined ||
    (toolsNeedHelp && !promptDismissed && appInfo?.promptToInstall === true)

  const onOpenChange = (next: boolean) => {
    if (next) return
    setRequested(undefined)
    setPromptDismissed(true)
    // Whatever happened in the dialog, look again.
    environment.recheck()
  }

  return (
    <EnvironmentContext
      value={{
        state: environment.state,
        recheck: environment.recheck,
        openInstall: () => setRequested('install'),
        openRepair: () => setRequested('repair'),
      }}
    >
      {/* `inert` keeps focus and clicks out of the page while the dialog is open. */}
      <div className="h-full" inert={open}>
        {children}
      </div>
      <InstallDialog open={open} mode={requested ?? autoMode} onOpenChange={onOpenChange} />
    </EnvironmentContext>
  )
}
