import { useTranslation } from 'react-i18next'
import { Hammer, PanelRightClose } from 'lucide-react'
import { Button } from '@renderer/components/ui/button'
import { Results } from '@renderer/components/run/check-panel'
import { JinjaTab } from './jinja-tab'
import { PreviewTab } from './preview-tab'
import { cn } from '@renderer/lib/utils'
import { useCheckStore } from '@renderer/stores/check-store'
import { useEditorStore } from '@renderer/stores/editor-store'
import { useNavigationStore, type EditorPanel } from '@renderer/stores/navigation-store'

const tabs: EditorPanel[] = ['lint', 'preview', 'jinja', 'search']

function LintTab({ path }: { path: string | undefined }) {
  const { t } = useTranslation()
  const lint = useCheckStore((state) => state.lint)
  const running = useCheckStore((state) => state.running === 'lint')
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-2 border-b px-3 py-2">
        <Button
          size="sm"
          variant="outline"
          disabled={!path || running}
          onClick={() => path && void lint(path)}
          data-testid="panel-lint-run"
        >
          {t('editor.panel.lintRun')}
        </Button>
        {path && <span className="truncate font-mono text-xs text-muted-foreground">{path}</span>}
      </div>
      <div className="min-h-0 flex-1 overflow-auto">
        {path ? (
          <Results kind="lint" path={path} />
        ) : (
          <p className="px-3 py-2 text-sm text-muted-foreground">{t('editor.panel.noFile')}</p>
        )}
      </div>
    </div>
  )
}

/** The AI search of modules is planned (M3-10): the tab says so instead of staying out. */
function SearchTab() {
  const { t } = useTranslation()
  return (
    <div
      className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center"
      data-testid="panel-search-planned"
    >
      <Hammer className="size-6 text-muted-foreground" aria-hidden />
      <span className="pw-badge-warning">{t('planned.badge')}</span>
      <p className="text-sm text-muted-foreground">{t('editor.panel.searchText')}</p>
      <p className="text-xs text-muted-foreground">{t('editor.panel.searchPlan')}</p>
    </div>
  )
}

/** Right of the editor: the lint findings of the open file, and the AI search (planned). */
export function EditorSidePanel() {
  const { t } = useTranslation()
  const panel = useNavigationStore((state) => state.editorPanel)
  const setPanel = useNavigationStore((state) => state.setEditorPanel)
  const path = useEditorStore((state) => state.tabs.find((tab) => tab.id === state.activeId)?.path)
  const count = useCheckStore((state) =>
    path === undefined ? 0 : state.findings.lint.filter((finding) => finding.path === path).length,
  )
  if (!panel) return null

  return (
    <aside
      className={cn(
        'flex shrink-0 flex-col border-l bg-card',
        panel === 'preview' || panel === 'jinja' ? 'w-[460px]' : 'w-80',
      )}
      aria-label={t('editor.panel.title')}
      data-testid="editor-panel"
    >
      <div role="tablist" className="flex h-9 shrink-0 items-stretch border-b bg-rail">
        {tabs.map((id) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={panel === id}
            onClick={() => setPanel(id)}
            data-testid={`panel-tab-${id}`}
            className={cn(
              'px-3.5 text-[13px] outline-none focus-visible:ring-[2px] focus-visible:ring-ring/60',
              panel === id ? 'pw-active-tab' : 'text-muted-foreground hover:bg-accent/40',
            )}
          >
            {t(`editor.panel.${id}`)}
            {id === 'lint' && count > 0 && (
              <span className="ml-1.5 text-warning" data-testid="panel-lint-count">
                {count}
              </span>
            )}
          </button>
        ))}
        <button
          type="button"
          onClick={() => setPanel(undefined)}
          aria-label={t('editor.panel.close')}
          title={t('editor.panel.close')}
          className="ml-auto px-2.5 text-muted-foreground outline-none hover:text-foreground focus-visible:ring-[2px] focus-visible:ring-ring/60"
        >
          <PanelRightClose className="size-4" aria-hidden />
        </button>
      </div>
      {panel === 'lint' ? (
        <LintTab path={path} />
      ) : panel === 'preview' ? (
        <PreviewTab path={path} />
      ) : panel === 'jinja' ? (
        <JinjaTab />
      ) : (
        <SearchTab />
      )}
    </aside>
  )
}
