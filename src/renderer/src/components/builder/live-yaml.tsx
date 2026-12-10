import { useTranslation } from 'react-i18next'
import { MonacoHost } from '@renderer/components/editor/monaco-host'
import { useEditorStore } from '@renderer/stores/editor-store'

/**
 * The YAML of the file below the blocks (the Baukasten area): the same text as the editor, so a
 * change here moves the blocks above, and one there changes this text. A line says whether the
 * two are in step and what the language server found.
 */
export function LiveYaml({
  tabId,
  path,
  invalid,
  findings,
}: {
  tabId: string
  path: string
  invalid: boolean
  findings: number
}) {
  const { t } = useTranslation()
  const save = useEditorStore((state) => state.save)
  return (
    <section
      className="flex h-1/3 max-h-72 min-h-36 shrink-0 flex-col border-t"
      aria-label={t('builder.live.title')}
    >
      <div
        className="flex items-center gap-3 border-b px-3 py-1 text-xs"
        data-testid="live-yaml-bar"
      >
        <span className="font-medium">{path.split('/').pop()}</span>
        <span className="flex-1 text-muted-foreground">{t('builder.live.hint')}</span>
        <span
          role="status"
          className={invalid ? 'text-destructive' : 'text-success'}
          data-testid="live-sync"
          data-state={invalid ? 'invalid' : 'synced'}
        >
          ● {invalid ? t('builder.live.invalid') : t('builder.live.synced')}
        </span>
        <span className="text-muted-foreground" data-testid="live-schema">
          {findings === 0
            ? t('builder.live.schemaOk')
            : t('builder.live.schemaFindings', { count: findings })}
        </span>
      </div>
      <div className="flex min-h-0 flex-1 flex-col">
        <MonacoHost tabId={tabId} path={path} onSave={() => void save(tabId)} />
      </div>
    </section>
  )
}
