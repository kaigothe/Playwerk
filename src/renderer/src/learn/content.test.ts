import { describe, expect, it } from 'vitest'
import { TERM_IDS, TOUR_IDS, termText, tourSteps } from './content'
import { TOUR_TARGETS } from './tours'

describe('learning content', () => {
  it.each(['de', 'en'] as const)('has every term and every tour in %s', (language) => {
    for (const id of TERM_IDS) expect(termText(language, id).length).toBeGreaterThan(20)
    for (const id of TOUR_IDS) {
      const steps = tourSteps(language, id)
      expect(steps.length).toBeGreaterThan(2)
      // One target (area, file or action) per step, in both languages.
      expect(steps.length).toBe(TOUR_TARGETS[id].length)
      for (const step of steps) {
        expect(step.title).not.toBe('')
        expect(step.markdown).not.toBe('')
      }
    }
  })
})
