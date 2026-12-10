import { create } from 'zustand'

const KEY = 'playwerk.builder.file'

/** The playbook the Baukasten area works on, remembered for the project it was chosen in. */
interface AreaState {
  project: string | undefined
  file: string | undefined
  /** Chooses a playbook of the project (undefined: the first one). */
  choose: (project: string, file: string | undefined) => void
  /** The remembered choice for this project, or undefined. */
  remembered: (project: string) => string | undefined
}

const read = (): { project?: string; file?: string } => {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '{}') as { project?: string; file?: string }
  } catch {
    return {}
  }
}

export const useBuilderAreaStore = create<AreaState>()((set, get) => ({
  project: read().project,
  file: read().file,
  choose(project, file) {
    try {
      localStorage.setItem(KEY, JSON.stringify({ project, file }))
    } catch {
      // not remembered
    }
    set({ project, file })
  },
  remembered: (project) => (get().project === project ? get().file : undefined),
}))
