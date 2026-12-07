import i18n from '@renderer/i18n'
import { sections, useNavigationStore } from '@renderer/stores/navigation-store'
import { useEditorStore } from '@renderer/stores/editor-store'
import { useExplorerStore } from '@renderer/stores/explorer-store'
import { useInventoryStore } from '@renderer/stores/inventory-store'
import { useProjectStore } from '@renderer/stores/project-store'
import { useTerminalStore } from '@renderer/stores/terminal-store'
import { useSettingsStore } from '@renderer/stores/settings-store'
import { useSnippetStore } from '@renderer/stores/snippet-store'
import { useThemeStore } from '@renderer/stores/theme-store'
import { registerCommands, type PaletteItem } from './registry'

const mac = typeof navigator !== 'undefined' && /Mac/.test(navigator.platform)
/** How a shortcut is written on this system. */
const mod = mac ? '⌘' : 'Ctrl+'

/*
 * The actions of the areas, entered into the palette. Titles are looked up when the palette opens.
 */

function command(
  id: string,
  title: string,
  run: PaletteItem['run'],
  extra: Partial<Pick<PaletteItem, 'shortcut' | 'keywords'>> = {},
): PaletteItem {
  return {
    id: `cmd:${id}`,
    kind: 'command',
    category: i18n.t('palette.kind.command'),
    title,
    run,
    ...extra,
  }
}

registerCommands('navigation', () =>
  sections.map((section): PaletteItem => ({
    id: `cmd:go-${section}`,
    kind: 'command',
    // The name of the area is the title, so typing it finds it first; the kind says where it goes.
    title: i18n.t(`nav.${section}`),
    category: i18n.t('palette.kind.goTo'),
    keywords: 'open öffnen go to',
    run: () => useNavigationStore.getState().setSection(section),
  })),
)

registerCommands('project', () => {
  const t = i18n.t.bind(i18n)
  const project = useProjectStore.getState()
  return [
    command('project-open', t('palette.projectOpen'), () => {
      useNavigationStore.getState().setSection('project')
      return project.openWithDialog()
    }),
    ...(project.project
      ? [
          command('project-close', t('palette.projectClose'), () => project.close(), {
            keywords: 'schließen close',
          }),
          command('files-refresh', t('palette.filesRefresh'), () =>
            useExplorerStore.getState().refresh(),
          ),
        ]
      : []),
  ]
})

registerCommands('editor', () => {
  const t = i18n.t.bind(i18n)
  const editor = useEditorStore.getState()
  const active = editor.tabs.find((tab) => tab.id === editor.activeId)
  return [
    ...(active
      ? [
          command('editor-save', t('palette.editorSave'), () => void editor.save(active.id), {
            shortcut: `${mod}S`,
          }),
          command('editor-close-tab', t('palette.editorCloseTab'), () =>
            editor.requestClose(active.id),
          ),
        ]
      : []),
    command('editor-lint-panel', t('palette.editorLintPanel'), () => {
      useNavigationStore.getState().setSection('editor')
      useNavigationStore.getState().setEditorPanel('lint')
    }),
  ]
})

registerCommands('run', () => {
  const t = i18n.t.bind(i18n)
  const navigation = useNavigationStore.getState()
  return [
    command('run-check', t('palette.runCheck'), () => navigation.openRun('check'), {
      keywords: 'dry run check diff',
    }),
    command('run-run', t('palette.runRun'), () => navigation.openRun('run'), {
      keywords: 'playbook ausführen',
    }),
    command(
      'run-lint',
      t('palette.runLint'),
      () => {
        navigation.setSection('run')
        navigation.setRunTab('check')
      },
      { keywords: 'ansible-lint prüfen' },
    ),
  ]
})

registerCommands('inventory', () => [
  command('inventory-reload', i18n.t('palette.inventoryReload'), () =>
    useInventoryStore.getState().reload(),
  ),
])

registerCommands('terminal', () => [
  command('terminal-disconnect-all', i18n.t('palette.terminalDisconnectAll'), () =>
    useTerminalStore.getState().disconnect(),
  ),
])

registerCommands('app', () => [
  command(
    'theme-toggle',
    i18n.t('palette.themeToggle'),
    () => {
      // As the button in the sidebar: the theme changes and is kept in the settings.
      const next = useThemeStore.getState().theme === 'dark' ? 'light' : 'dark'
      useThemeStore.getState().setTheme(next)
      void useSettingsStore.getState().update({ theme: next })
    },
    {
      keywords: 'dark light dunkel hell theme',
    },
  ),
])

// Every snippet can be put into the open file from the palette (the placeholders are asked for).
registerCommands('snippets', () =>
  (useSnippetStore.getState().list?.snippets ?? []).map((snippet) =>
    command(
      `snippet-${snippet.id}`,
      i18n.t('snippets.insertCommand', { name: snippet.name }),
      async () => {
        const filled = await useSnippetStore.getState().fill(snippet)
        if (filled === undefined) return
        useNavigationStore.getState().setSection('editor')
        await useEditorStore.getState().insertTask(filled)
      },
      { keywords: `snippet ${snippet.description}` },
    ),
  ),
)
