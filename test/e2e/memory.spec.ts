import { expect, test } from './fixtures'
import { MEMORY_LIMIT_MB, MEMORY_WARN_MB, measureAppMemory } from './memory'

test('app stays within the RAM budget', async ({ app, window }, testInfo) => {
  await expect(window.getByRole('img', { name: 'Playwerk' })).toBeVisible()
  // Let start-up work settle before measuring.
  await window.waitForTimeout(2_000)

  const report = await measureAppMemory(app)
  await testInfo.attach('memory.json', {
    body: JSON.stringify(report, null, 2),
    contentType: 'application/json',
  })
  console.log(`App memory: ${report.totalMb} MB across ${report.processes.length} processes`)

  if (report.totalMb > MEMORY_WARN_MB) {
    testInfo.annotations.push({
      type: 'warning',
      description: `App uses ${report.totalMb} MB, above the ${MEMORY_WARN_MB} MB warning threshold`,
    })
  }
  expect(report.totalMb).toBeLessThan(MEMORY_LIMIT_MB)
})
