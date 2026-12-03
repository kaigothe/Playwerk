import { useTranslation } from 'react-i18next'
import { useAppInfo } from '@renderer/hooks/use-app-info'
import { useEnvironmentContext } from '@renderer/hooks/use-environment-context'
import { useProjectStore } from '@renderer/stores/project-store'

/**
 * Project and Ansible version at a glance. The Git branch joins them with M1-06, which reads
 * the Git status anyway.
 */
export function StatusBar() {
  const { t } = useTranslation()
  const appInfo = useAppInfo()
  const project = useProjectStore((state) => state.project)
  const { state } = useEnvironmentContext()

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
      <span data-testid="status-ansible">{ansibleText}</span>
      <span className="ml-auto truncate" data-testid="about-line">
        {appInfo && (
          <>
            {t('about.version', { version: appInfo.version })} ·{' '}
            {t('about.versions', appInfo.versions)}
          </>
        )}
      </span>
    </footer>
  )
}
