import { useEffect, useState, type DragEvent } from 'react'
import { EnvironmentProvider } from '@renderer/components/environment-context'
import { ExplorerPanel } from '@renderer/components/explorer/explorer-panel'
import { AppHeader } from '@renderer/components/layout/app-header'
import { Sidebar } from '@renderer/components/layout/sidebar'
import { StatusBar } from '@renderer/components/layout/status-bar'
import { useBootstrap } from '@renderer/hooks/use-bootstrap'
import { EnvironmentFrame } from '@renderer/components/environments/environment-frame'
import { useInventoryForEnvironments } from '@renderer/hooks/use-environments'
import { useAiModel } from '@renderer/hooks/use-ai-model'
import { useConnections } from '@renderer/hooks/use-connections'
import { useNotificationTargets } from '@renderer/hooks/use-notification-targets'
import { useLsp } from '@renderer/hooks/use-lsp'
import { useUnsavedGuard } from '@renderer/hooks/use-unsaved-guard'
import { useGitAutoFetch } from '@renderer/hooks/use-git-auto-fetch'
import { useWorkspace } from '@renderer/hooks/use-workspace'
import { useNavigationStore } from '@renderer/stores/navigation-store'
import { getRuntime } from '@renderer/editor/runtime'
import { useProjectStore } from '@renderer/stores/project-store'
import { useTerminalStore } from '@renderer/stores/terminal-store'
import { useThemeStore } from '@renderer/stores/theme-store'
import { UnlockDialog } from '@renderer/components/vault/unlock-dialog'
import { EditorView } from '@renderer/components/editor/editor-view'
import { InventoryView } from '@renderer/views/inventory-view'
import { ProjectView } from '@renderer/views/project-view'
import { LearnDock } from '@renderer/learn/learn-dock'
import { CommandPalette } from '@renderer/components/palette/command-palette'
import { useCommandPaletteShortcut } from '@renderer/hooks/use-command-palette-shortcut'
import { GitView } from '@renderer/views/git-view'
import { ModulesView } from '@renderer/views/modules-view'
import { BuilderAreaView } from '@renderer/views/builder-area'
import { VaultView } from '@renderer/views/vault-view'
import { VariablesView } from '@renderer/views/variables-view'
import { RunView } from '@renderer/views/run-view'
import { SettingsView } from '@renderer/views/settings-view'
import { TerminalView } from '@renderer/views/terminal-view'

function CurrentView() {
  const section = useNavigationStore((state) => state.section)
  switch (section) {
    case 'project':
      return <ProjectView />
    case 'editor':
      return <EditorView />
    case 'git':
      return <GitView />
    case 'inventory':
      return <InventoryView />
    case 'variables':
      return <VariablesView />
    case 'run':
      return <RunView />
    case 'terminal':
      // Drawn by the shell below: its terminals must stay connected while another area is open.
      return null
    case 'modules':
      return <ModulesView />
    case 'builder':
      return <BuilderAreaView />
    case 'vault':
      return <VaultView />
    case 'settings':
      return <SettingsView />
  }
}

/** The terminals stay mounted (hidden) while another area is open, so their connections live on. */
function PersistentTerminals() {
  const section = useNavigationStore((state) => state.section)
  const used = useTerminalStore((state) => state.tabs.length > 0)
  if (section !== 'terminal' && !used) return null
  return (
    <div className={section === 'terminal' ? 'h-full' : 'hidden'}>
      <TerminalView />
    </div>
  )
}

function Shell() {
  const theme = useThemeStore((state) => state.theme)
  const setSection = useNavigationStore((state) => state.setSection)
  const openPath = useProjectStore((state) => state.openPath)
  const hasProject = useProjectStore((state) => state.project !== null)
  const section = useNavigationStore((state) => state.section)
  const [dragging, setDragging] = useState(false)

  useBootstrap()
  useWorkspace()
  useLsp()
  useConnections()
  useAiModel()
  useNotificationTargets()
  useInventoryForEnvironments()
  useUnsavedGuard()
  useCommandPaletteShortcut()
  useGitAutoFetch()

  // The editor is big; it loads while the user looks at the project, not at the first file.
  useEffect(() => {
    if (!hasProject) return
    const load = () => void getRuntime().catch(() => undefined)
    if (typeof requestIdleCallback === 'function') {
      const id = requestIdleCallback(load, { timeout: 3000 })
      return () => cancelIdleCallback(id)
    }
    const id = setTimeout(load, 500)
    return () => clearTimeout(id)
  }, [hasProject])

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark')
  }, [theme])

  // A folder dropped anywhere on the window opens as the project.
  const onDrop = (event: DragEvent) => {
    event.preventDefault()
    setDragging(false)
    const file = event.dataTransfer.files[0]
    if (!file) return
    const path = window.playwerk.files.pathForFile(file)
    setSection('project')
    if (path) void openPath(path)
  }

  return (
    <div
      className="flex h-full flex-col"
      onDragOver={(event) => {
        if (event.dataTransfer.types.includes('Files')) {
          event.preventDefault()
          setDragging(true)
        }
      }}
      onDragLeave={(event) => {
        if (event.currentTarget === event.target) setDragging(false)
      }}
      onDrop={onDrop}
      data-dragging={dragging || undefined}
    >
      <AppHeader />
      <div className="flex min-h-0 flex-1">
        <Sidebar />
        {hasProject && section !== 'settings' && <ExplorerPanel />}
        <div className="flex min-w-0 flex-1 flex-col">
          <main className="min-h-0 flex-1">
            <CurrentView />
            <PersistentTerminals />
          </main>
          <StatusBar />
        </div>
      </div>
      <UnlockDialog />
      <EnvironmentFrame />
      <CommandPalette />
      <LearnDock />
    </div>
  )
}

export function App() {
  return (
    <EnvironmentProvider>
      <Shell />
    </EnvironmentProvider>
  )
}
