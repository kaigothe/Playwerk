import type { CleanupFinding } from '@shared/cleanup'

/** Whether the report can take this finding out of its file by itself. */
export const canRemove = (finding: CleanupFinding): boolean =>
  finding.certainty === 'sure' &&
  finding.line !== undefined &&
  finding.name !== undefined &&
  (finding.kind === 'unused-variable' || finding.kind === 'redundant-definition')
