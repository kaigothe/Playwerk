import type { Section } from '@renderer/stores/navigation-store'
import type { TourId } from './content'

/** What a step of a tour shows next to its text: an area to go to, a file to open, an action. */
export interface StepTarget {
  section?: Section
  /** A file of the project (the example project) to open in the editor. */
  file?: string
  /** The step's own button. */
  action?: 'openExample'
}

/** One entry per step, in the order of the headings in `content/<language>/tours/<id>.md`. */
export const TOUR_TARGETS: Record<TourId, StepTarget[]> = {
  'first-playbook': [
    { section: 'project', action: 'openExample' },
    { section: 'inventory' },
    { section: 'editor', file: '01-erstes-playbook.yml' },
    { section: 'run' },
    { section: 'run' },
    { section: 'run' },
  ],
  'value-origin': [
    { section: 'editor', file: 'inventory/group_vars/all.yml' },
    { section: 'variables' },
    { section: 'variables' },
    { section: 'run' },
  ],
  'safe-production': [
    { section: 'run' },
    { section: 'run' },
    { section: 'run' },
    { section: 'git' },
    { section: 'run' },
  ],
}
