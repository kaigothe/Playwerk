import { create } from 'zustand'

export const sections = [
  'project',
  'editor',
  'git',
  'inventory',
  'variables',
  'modules',
  'builder',
  'run',
  'terminal',
  'vault',
  'settings',
] as const
export type Section = (typeof sections)[number]

/** Areas that are drawn in the mockups but not built yet: they show a hint instead. */
export const plannedSections = ['builder', 'vault'] as const
export type PlannedSection = (typeof plannedSections)[number]

export function isPlanned(section: Section): section is PlannedSection {
  return (plannedSections as readonly string[]).includes(section)
}

export type EditorPanel = 'lint' | 'preview' | 'jinja' | 'search'
export type RunTab = 'run' | 'check' | 'history' | 'drift'
export type RunMode = 'check' | 'run'

interface NavigationState {
  section: Section
  setSection: (section: Section) => void
  /** The side panel of the editor: which tab is open, or none. */
  editorPanel: EditorPanel | undefined
  setEditorPanel: (panel: EditorPanel | undefined) => void
  /** The tab shown in the Run area. */
  runTab: RunTab
  setRunTab: (tab: RunTab) => void
  /** The server or group the header aims at; empty means all. Shared with the run form. */
  target: string
  setTarget: (target: string) => void
  /** Set by the header buttons; the run form takes it over once and clears it. */
  requestedMode: RunMode | undefined
  clearRequestedMode: () => void
  /** Opens the Run area with the form in the given mode. */
  openRun: (mode: RunMode) => void
}

export const useNavigationStore = create<NavigationState>()((set) => ({
  section: 'project',
  setSection: (section) => set({ section }),
  editorPanel: 'lint',
  setEditorPanel: (editorPanel) => set({ editorPanel }),
  runTab: 'run',
  setRunTab: (runTab) => set({ runTab }),
  target: '',
  setTarget: (target) => set({ target }),
  requestedMode: undefined,
  clearRequestedMode: () => set({ requestedMode: undefined }),
  openRun: (mode) => set({ section: 'run', runTab: 'run', requestedMode: mode }),
}))
