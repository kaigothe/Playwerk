import { create } from 'zustand'
import type { TourId } from './content'

interface LearnState {
  open: boolean
  tour: TourId | undefined
  step: number
  setOpen: (open: boolean) => void
  start: (tour: TourId) => void
  leave: () => void
  go: (step: number) => void
}

export const useLearnStore = create<LearnState>()((set) => ({
  open: false,
  tour: undefined,
  step: 0,
  setOpen: (open) => set({ open }),
  start: (tour) => set({ tour, step: 0, open: true }),
  leave: () => set({ tour: undefined, step: 0 }),
  go: (step) => set({ step }),
}))
