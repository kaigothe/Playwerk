import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, FolderOpen, FolderPlus, Minus, TriangleAlert, X } from 'lucide-react'
import lockupOnDark from '@assets/logo/playwerk-lockup-dark-bg.svg'
import lockupOnLight from '@assets/logo/playwerk-lockup-light-bg.svg'
import type { ProjectConfigState, ProjectInfo } from '@shared/project'
import { Button } from '@renderer/components/ui/button'
import { errorMessageKey } from '@renderer/lib/ipc'
import { CreateProjectDialog } from '@renderer/components/project/create-project-dialog'
import { EnvironmentsEditor } from '@renderer/components/environments/environments-editor'
import { useProjectStore } from '@renderer/stores/project-store'
import { useThemeStore } from '@renderer/stores/theme-store'

function Fact({ found, label, detail }: { found: boolean; label: string; detail?: string }) {
  const Icon = found ? Check : Minus
  return (
    <li className="flex items-baseline gap-2 py-1 text-sm">
      <Icon
        className={
          found
            ? 'size-4 shrink-0 translate-y-0.5 text-primary'
            : 'size-4 shrink-0 translate-y-0.5 text-muted-foreground'
        }
        aria-hidden
      />
      <span className={found ? undefined : 'text-muted-foreground'}>{label}</span>
      {detail && <span className="font-mono text-xs text-muted-foreground">{detail}</span>}
    </li>
  )
}

function ConfigSummary({ config }: { config: ProjectConfigState }) {
  const { t } = useTranslation()

  if (config.status === 'none') {
    return <p className="text-sm text-muted-foreground">{t('project.config.none')}</p>
  }
  if (config.status === 'invalid') {
    return (
      <div className="flex items-start gap-2 text-sm" role="alert" data-testid="config-error">
        <TriangleAlert className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden />
        <div>
          <p>{t(`project.config.error.${config.error}`)}</p>
          <p className="font-mono text-xs break-words text-muted-foreground">{config.detail}</p>
        </div>
      </div>
    )
  }
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm" data-testid="config-ok">
      <dt className="text-muted-foreground">{t('project.config.inventory')}</dt>
      <dd className="font-mono text-xs">{config.config.inventory ?? t('project.config.notSet')}</dd>
      <dt className="text-muted-foreground">{t('project.config.vaultIds')}</dt>
      <dd className="font-mono text-xs">
        {config.config.vaultIds.length > 0
          ? config.config.vaultIds.join(', ')
          : t('project.config.notSet')}
      </dd>
    </dl>
  )
}

function OpenProject({ project }: { project: ProjectInfo }) {
  const { t } = useTranslation()
  const close = useProjectStore((state) => state.close)
  const { facts } = project

  return (
    <div className="flex flex-col gap-6" data-testid="project-details">
      <header className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="font-display text-2xl">{project.name}</h1>
          <p className="truncate font-mono text-xs text-muted-foreground" title={project.path}>
            {project.path}
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={() => void close()}>
          <X aria-hidden /> {t('project.close')}
        </Button>
      </header>

      {!project.looksLikeAnsible && (
        <div
          className="flex items-start gap-2 rounded-md border border-destructive/50 p-3 text-sm"
          role="status"
          data-testid="not-ansible-hint"
        >
          <TriangleAlert className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden />
          {t('project.notAnsible')}
        </div>
      )}

      <section aria-labelledby="found-heading">
        <h2 id="found-heading" className="mb-1 font-display text-base">
          {t('project.found')}
        </h2>
        <ul>
          <Fact found={facts.hasAnsibleCfg} label="ansible.cfg" />
          <Fact
            found={facts.inventories.length > 0}
            label={t('project.inventories')}
            detail={facts.inventories.join(', ')}
          />
          <Fact found={facts.hasPlaybooksDir} label="playbooks/" />
          <Fact found={facts.hasRolesDir} label="roles/" />
          <Fact found={facts.hasCollectionsRequirements} label="collections/requirements.yml" />
        </ul>
      </section>

      <section aria-labelledby="config-heading">
        <h2 id="config-heading" className="mb-1 font-display text-base">
          .playwerk/project.json
        </h2>
        <ConfigSummary config={project.config} />
      </section>

      {project.config.status !== 'invalid' && (
        <section aria-labelledby="environments-heading">
          <h2 id="environments-heading" className="mb-1 font-display text-base">
            {t('environments.title')}
          </h2>
          <EnvironmentsEditor key={project.path} />
        </section>
      )}
    </div>
  )
}

function Welcome() {
  const { t } = useTranslation()
  const theme = useThemeStore((state) => state.theme)
  return (
    <div className="flex flex-col items-center gap-4 text-center">
      <img
        src={theme === 'dark' ? lockupOnDark : lockupOnLight}
        alt={t('app.name')}
        width={320}
        draggable={false}
      />
      <p className="font-display text-lg text-muted-foreground">{t('app.tagline')}</p>
    </div>
  )
}

export function ProjectView() {
  const { t } = useTranslation()
  const project = useProjectStore((state) => state.project)
  const recent = useProjectStore((state) => state.recent)
  const error = useProjectStore((state) => state.error)
  const loaded = useProjectStore((state) => state.loaded)
  const openWithDialog = useProjectStore((state) => state.openWithDialog)
  const openPath = useProjectStore((state) => state.openPath)
  const [creating, setCreating] = useState(false)

  const others = recent.filter((entry) => entry.path !== project?.path)

  return (
    <section className="mx-auto flex h-full max-w-2xl flex-col gap-6 overflow-auto p-8">
      {loaded && !project && <Welcome />}
      {project && <OpenProject project={project} />}

      <div className="flex flex-col items-center gap-2">
        <Button onClick={() => void openWithDialog()} data-testid="open-project">
          <FolderOpen aria-hidden /> {t('project.open')}
        </Button>
        <Button variant="outline" onClick={() => setCreating(true)} data-testid="create-project">
          <FolderPlus aria-hidden /> {t('project.create.button')}
        </Button>
        {!project && <p className="text-sm text-muted-foreground">{t('project.dropHint')}</p>}
        {error && (
          <p className="text-sm text-destructive" role="alert" data-testid="project-error">
            {t(errorMessageKey(error))}
          </p>
        )}
      </div>

      <CreateProjectDialog open={creating} onClose={() => setCreating(false)} />

      {others.length > 0 && (
        <section aria-labelledby="recent-heading">
          <h2 id="recent-heading" className="mb-1 font-display text-base">
            {t('project.recent')}
          </h2>
          <ul className="divide-y">
            {others.map((entry) => (
              <li key={entry.path}>
                <button
                  type="button"
                  disabled={!entry.exists}
                  onClick={() => void openPath(entry.path)}
                  className="flex w-full flex-col items-start py-2 text-left outline-none hover:bg-accent/50 focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-50"
                >
                  <span className="text-sm">{entry.name}</span>
                  <span className="max-w-full truncate font-mono text-xs text-muted-foreground">
                    {entry.exists ? entry.path : t('project.missing', { path: entry.path })}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </section>
  )
}
