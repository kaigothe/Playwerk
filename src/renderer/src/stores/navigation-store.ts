import { create } from 'zustand'

export const sections = ['project', 'editor', 'inventory', 'variables', 'run', 'settings'] as const
export type Section = (typeof sections)[number]

interface NavigationState {
  section: Section
  setSection: (section: Section) => void
}

export const useNavigationStore = create<NavigationState>()((set) => ({
  section: 'project',
  setSection: (section) => set({ section }),
}))
