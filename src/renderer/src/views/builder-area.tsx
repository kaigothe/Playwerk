import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Blocks, Save } from 'lucide-react'
import { BuilderView } from '@renderer/components/builder/builder-view'
import { Button } from '@renderer/components/ui/button'
import { Busy } from '@renderer/components/ui/spinner'
import { useProjectPlaybooks } from '@renderer/hooks/use-project-playbooks'
import { useBuilderAreaStore } from '@renderer/stores/builder-area-store'
import { useEditorStore } from '@renderer/stores/editor-store'
import { useExplorerStore } from '@renderer/stores/explorer-store'
import { useProjectStore } from '@renderer/stores/project-store'

const NEW_PLAY = '- name: Neues Play\n  hosts: all\n'

/** A name for a new playbook that is not taken yet. */
function freeName(taken: string[]): string {
  for (let n = 1; ; n++) {
    const name = n === 1 ? 'playbook.yml' : `playbook-${n}.yml`
    if (!taken.includes(name)) return name
  }
}

/**
 * The Baukasten area (M4-09): one playbook of the project as palette, flow and properties, with
 * its YAML below. It works on the same open file (the same text) as an editor tab, so what is
 * built here shows in the editor and back; only playbooks can be chosen.
 */
export function BuilderAreaView() {
  const { t } = useTranslation()
  const project = useProjectStore((state) => state.project?.path)
  const [reload, setReload] = useState(0)
  const playbooks = useProjectPlaybooks(reload)
  const remembered = useBuilderAreaStore((state) =>
    project ? state.remembered(project) : undefined,
  )
  const choose = useBuilderAreaStore((state) => state.choose)
  const openFile = useEditorStore((state) => state.openFile)
  const save = useEditorStore((state) => state.save)
  const activePath = useEditorStore(
    (state) => state.tabs.find((tab) => tab.id === state.activeId)?.path,
  )
  const [creating, setCreating] = useState(false)

  // The playbook of the area: the remembered one, else the one open in the editor, else the first.
  const chosen = useMemo(() => {
    if (remembered && playbooks.includes(remembered)) return remembered
    if (activePath && playbooks.includes(activePath)) return activePath
    return playbooks[0]
  }, [remembered, activePath, playbooks])

  useEffect(() => {
    if (chosen) void openFile(chosen)
  }, [chosen, openFile])

  const tab = useEditorStore((state) => state.tabs.find((candidate) => candidate.path === chosen))

  const create = async () => {
    if (!project) return
    setCreating(true)
    try {
      const path = freeName(playbooks)
      const done = await useExplorerStore.getState().create(path, 'file')
      if (!done) return
      await openFile(path)
      const opened = useEditorStore.getState().tabs.find((candidate) => candidate.path === path)
      if (opened) {
        await useEditorStore.getState().applyText(opened.id, NEW_PLAY)
        // Saved at once: only a file with a play is a playbook for the list.
        await useEditorStore.getState().save(opened.id)
      }
      choose(project, path)
      setReload((count) => count + 1)
    } finally {
      setCreating(false)
    }
  }

  if (playbooks.length === 0) {
    return (
      <section
        className="flex h-full flex-col items-center justify-center gap-3 p-8 text-center"
        aria-label={t('nav.builder')}
        data-testid="builder-area-empty"
      >
        <Blocks className="size-8 text-muted-foreground" aria-hidden />
        <h1 className="font-display text-2xl">{t('builder.area.emptyTitle')}</h1>
        <p className="max-w-md text-sm text-muted-foreground">{t('builder.area.emptyText')}</p>
        <Button onClick={() => void create()} disabled={creating} data-testid="builder-area-create">
          {t('builder.area.create')}
        </Button>
      </section>
    )
  }

  return (
    <section
      className="flex h-full min-h-0 flex-col"
      aria-label={t('nav.builder')}
      data-testid="builder-area"
    >
      <div className="flex items-center gap-3 border-b px-4 py-2 text-sm">
        <Blocks className="size-4" aria-hidden />
        <h1 className="font-display text-base">{t('nav.builder')}</h1>
        <label className="flex items-center gap-2">
          <span className="text-muted-foreground">{t('builder.area.file')}</span>
          <select
            value={chosen ?? ''}
            onChange={(event) => project && choose(project, event.target.value)}
            className="rounded-md border bg-background px-2 py-1"
            data-testid="builder-area-file"
          >
            {playbooks.map((entry) => (
              <option key={entry} value={entry}>
                {entry}
              </option>
            ))}
          </select>
        </label>
        <span className="flex-1" />
        {tab?.dirty && (
          <span className="text-xs text-muted-foreground" data-testid="builder-area-dirty">
            {t('builder.area.dirty')}
          </span>
        )}
        <Button
          size="sm"
          variant="outline"
          disabled={!tab?.dirty || tab.saving}
          onClick={() => tab && void save(tab.id)}
          data-testid="builder-area-save"
        >
          <Save aria-hidden />
          {t('builder.area.save')}
        </Button>
      </div>
      {!tab || tab.status === 'loading' ? (
        <div className="p-6">
          <Busy label={t('builder.area.loading')} />
        </div>
      ) : tab.status === 'text' ? (
        <div className="flex min-h-0 flex-1 flex-col">
          <BuilderView key={tab.id} tabId={tab.id} path={tab.path} layout="area" />
        </div>
      ) : (
        <p className="p-6 text-sm text-muted-foreground" data-testid="builder-area-notext">
          {t('builder.area.notText')}
        </p>
      )}
    </section>
  )
}
