import { useTranslation } from 'react-i18next'
import { useState } from 'react'
import { GitBranch, Plug, PlugZap } from 'lucide-react'
import { Button } from '@renderer/components/ui/button'
import { useTerminalStore } from '@renderer/stores/terminal-store'
import { VaultStatus } from '@renderer/components/vault/vault-status'
import { useAppInfo } from '@renderer/hooks/use-app-info'
import { useEnvironmentContext } from '@renderer/hooks/use-environment-context'
import { useExplorerStore } from '@renderer/stores/explorer-store'
import { useProjectStore } from '@renderer/stores/project-store'

/** The servers with an open SSH connection, with a way to end one or all of them. */
function Connections() {
  const { t } = useTranslation()
  const connected = useTerminalStore((state) => state.connected)
  const disconnect = useTerminalStore((state) => state.disconnect)
  const [open, setOpen] = useState(false)
  if (connected.length === 0) return null
  return (
    <span className="relative" data-testid="status-connections">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        className="flex items-center gap-1 rounded px-1 hover:bg-accent"
        data-testid="status-connections-toggle"
      >
        <span className="size-1.5 rounded-full bg-success" aria-hidden />
        {t('terminal.connected', { count: connected.length })}
      </button>
      {open && (
        <div
          className="absolute bottom-full left-0 z-40 mb-1 flex min-w-56 flex-col gap-1 rounded-md border bg-background p-2 text-foreground shadow-md"
          data-testid="status-connections-menu"
        >
          {connected.map((host) => (
            <div key={host} className="flex items-center gap-2">
              <span className="mr-auto truncate">{host}</span>
              <Button
                size="sm"
                variant="outline"
                onClick={() => void disconnect(host)}
                data-testid={`status-disconnect-${host}`}
              >
                <Plug aria-hidden />
                {t('terminal.disconnectShort')}
              </Button>
            </div>
          ))}
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              void disconnect()
              setOpen(false)
            }}
            data-testid="status-disconnect-all"
          >
            <PlugZap aria-hidden />
            {t('terminal.disconnectAll')}
          </Button>
        </div>
      )}
    </span>
  )
}

/**
 * Project and Ansible version at a glance. The Git branch joins them with M1-06, which reads
 * the Git status anyway.
 */
export function StatusBar() {
  const { t } = useTranslation()
  const appInfo = useAppInfo()
  const project = useProjectStore((state) => state.project)
  const { state } = useEnvironmentContext()
  const git = useExplorerStore((state) => state.git)

  const ansible =
    state.status === 'ready'
      ? state.report.tools.find((tool) => tool.name === 'ansible')
      : undefined

  let ansibleText: string
  if (state.status !== 'ready') ansibleText = t('status.ansibleChecking')
  else if (ansible?.version) ansibleText = t('status.ansible', { version: ansible.version })
  else ansibleText = t('status.ansibleMissing')

  return (
    <footer
      className="flex items-center gap-4 border-t px-3 py-1.5 text-xs text-muted-foreground"
      data-testid="status-bar"
    >
      <span data-testid="status-project" className="truncate">
        {project ? t('status.project', { name: project.name }) : t('status.noProject')}
      </span>
      {project && git?.isRepo && git.branch && (
        <span className="flex items-center gap-1" data-testid="status-git">
          <GitBranch className="size-3.5" aria-hidden />
          <span
            title={
              git.detached
                ? t('git.detached', { commit: git.branch })
                : t('git.branch', { branch: git.branch })
            }
          >
            {git.branch}
          </span>
          {git.ahead !== undefined && git.ahead > 0 && (
            <span title={t('git.ahead', { count: git.ahead })}>↑{git.ahead}</span>
          )}
          {git.behind !== undefined && git.behind > 0 && (
            <span title={t('git.behind', { count: git.behind })}>↓{git.behind}</span>
          )}
        </span>
      )}
      <span data-testid="status-controller">
        {state.status === 'ready'
          ? t('status.controller', { kind: t(`status.controllerKind.${state.report.controller}`) })
          : null}
      </span>
      <span data-testid="status-ansible">{ansibleText}</span>
      <VaultStatus />
      <Connections />
      {/* Only the version of Playwerk; Electron, Chrome and Node are in the tooltip for error reports. */}
      <span
        className="ml-auto truncate"
        data-testid="about-line"
        title={appInfo ? t('about.versions', appInfo.versions) : undefined}
      >
        {appInfo && t('about.version', { version: appInfo.version })}
      </span>
    </footer>
  )
}
