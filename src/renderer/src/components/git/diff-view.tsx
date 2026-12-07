import { useTranslation } from 'react-i18next'
import type { DiffHunk, DiffLine, FileDiff } from '@shared/git'
import { Button } from '@renderer/components/ui/button'
import { cn } from '@renderer/lib/utils'
import { splitRows } from './diff-rows'

export type DiffMode = 'unified' | 'split'

const tone: Record<DiffLine['type'], string> = {
  context: '',
  add: 'bg-success/15',
  del: 'bg-destructive/15',
}
/** Sign next to the number, so the kind of a line is not told by colour alone. */
const sign: Record<DiffLine['type'], string> = { context: ' ', add: '+', del: '−' }

function Unified({ hunk }: { hunk: DiffHunk }) {
  const { t } = useTranslation()
  return (
    <>
      {hunk.lines.map((line, index) => (
        <tr key={index} className={tone[line.type]} data-line={line.type}>
          <td className="w-12 px-2 text-right text-muted-foreground select-none">
            {line.oldNo ?? ''}
          </td>
          <td className="w-12 px-2 text-right text-muted-foreground select-none">
            {line.newNo ?? ''}
          </td>
          <td className="w-4 text-center text-muted-foreground select-none">{sign[line.type]}</td>
          <td className="px-2 break-all whitespace-pre-wrap">
            {line.text}
            {line.noNewline && (
              <span className="ml-2 text-xs text-muted-foreground select-none">
                {t('gitView.diff.noNewline')}
              </span>
            )}
          </td>
        </tr>
      ))}
    </>
  )
}

function Split({ hunk }: { hunk: DiffHunk }) {
  return (
    <>
      {splitRows(hunk).map((row, index) => (
        <tr key={index} data-line="split">
          <Row row={row} />
        </tr>
      ))}
    </>
  )
}

function Row({ row }: { row: ReturnType<typeof splitRows>[number] }) {
  return (
    <>
      <Side line={row.left} side="old" />
      <Side line={row.right} side="new" border />
    </>
  )
}

function Side({
  line,
  side,
  border,
}: {
  line: DiffLine | undefined
  side: 'old' | 'new'
  border?: boolean
}) {
  const type = line?.type === 'context' ? 'context' : side === 'old' ? 'del' : 'add'
  return (
    <>
      <td
        className={cn(
          'w-12 px-2 text-right text-muted-foreground select-none',
          line && tone[type],
          border && 'border-l',
        )}
      >
        {(side === 'old' ? line?.oldNo : line?.newNo) ?? ''}
      </td>
      <td className={cn('px-2 break-all whitespace-pre-wrap', line && tone[type])}>
        {line ? `${sign[type]} ${line.text}` : ''}
      </td>
    </>
  )
}

/** The change of one file: hunks with line numbers, one below the other or side by side. */
export function DiffView({
  diff,
  mode,
  onOpenInEditor,
}: {
  diff: FileDiff
  mode: DiffMode
  onOpenInEditor: () => void
}) {
  const { t } = useTranslation()
  if (diff.status !== 'text') {
    return (
      <div
        className="flex flex-col items-start gap-3 p-4 text-sm text-muted-foreground"
        data-testid="diff-note"
        data-status={diff.status}
      >
        <p>{t(`gitView.diff.${diff.status}`)}</p>
        {diff.status === 'too-large' && (
          <Button size="sm" variant="outline" onClick={onOpenInEditor}>
            {t('gitView.changes.openInEditor')}
          </Button>
        )}
      </div>
    )
  }
  return (
    <div className="overflow-auto font-mono text-[13px]" data-testid="diff" data-mode={mode}>
      {diff.mode && (
        <p className="border-b px-3 py-1.5 text-xs text-muted-foreground" data-testid="diff-mode">
          {t('gitView.diff.modeChange', { from: diff.mode.from, to: diff.mode.to })}
        </p>
      )}
      <table className="w-full border-collapse">
        {diff.hunks.map((hunk, index) => (
          <tbody key={index} data-testid="diff-hunk">
            <tr className="bg-muted/50 text-xs text-muted-foreground">
              <td colSpan={4} className="px-3 py-1">
                {hunk.header}
              </td>
            </tr>
            {mode === 'unified' ? <Unified hunk={hunk} /> : <Split hunk={hunk} />}
          </tbody>
        ))}
      </table>
    </div>
  )
}
