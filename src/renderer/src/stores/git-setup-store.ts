import { create } from 'zustand'

/** Whether the setup assistant is open and where it starts (M6-04). */
interface SetupState {
  open: boolean
  startAt: 'repo' | 'remote'
  show: (startAt: 'repo' | 'remote') => void
  close: () => void
}

export const useGitSetupStore = create<SetupState>()((set) => ({
  open: false,
  startAt: 'repo',
  show: (startAt) => set({ open: true, startAt }),
  close: () => set({ open: false }),
}))
