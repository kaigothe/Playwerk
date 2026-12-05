import { useEffect, useState, type DragEvent } from 'react'
import { EnvironmentProvider } from '@renderer/components/environment-context'
import { ExplorerPanel } from '@renderer/components/explorer/explorer-panel'
import { AppHeader } from '@renderer/components/layout/app-header'
import { Sidebar } from '@renderer/components/layout/sidebar'
import { StatusBar } from '@renderer/components/layout/status-bar'
import { useBootstrap } from '@renderer/hooks/use-bootstrap'
import { EnvironmentFrame } from '@renderer/components/environments/environment-frame'
import { useInventoryForEnvironments } from '@renderer/hooks/use-environments'
import { useLsp } from '@renderer/hooks/use-lsp'
import { useUnsavedGuard } from '@renderer/hooks/use-unsaved-guard'
import { useWorkspace } from '@renderer/hooks/use-workspace'
import { useNavigationStore } from '@renderer/stores/navigation-store'
import { useProjectStore } from '@renderer/stores/project-store'
import { useThemeStore } from '@renderer/stores/theme-store'
import { UnlockDialog } from '@renderer/components/vault/unlock-dialog'
import { EditorView } from '@renderer/components/editor/editor-view'
import { InventoryView } from '@renderer/views/inventory-view'
import { ProjectView } from '@renderer/views/project-view'
import { PlannedView } from '@renderer/views/planned-view'
import { VariablesView } from '@renderer/views/variables-view'
import { RunView } from '@renderer/views/run-view'
import { SettingsView } from '@renderer/views/settings-view'

function CurrentView() {
  const section = useNavigationStore((state) => state.section)
  switch (section) {
    case 'project':
      return <ProjectView />
    case 'editor':
      return <EditorView />
    case 'inventory':
      return <InventoryView />
    case 'variables':
      return <VariablesView />
    case 'run':
      return <RunView />
    case 'modules':
    case 'builder':
    case 'vault':
      return <PlannedView section={section} />
    case 'settings':
      return <SettingsView />
  }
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
  useInventoryForEnvironments()
  useUnsavedGuard()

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
          </main>
          <StatusBar />
        </div>
      </div>
      <UnlockDialog />
      <EnvironmentFrame />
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
