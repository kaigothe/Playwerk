import { useTranslation } from 'react-i18next'
import type { GitFileState } from '@shared/workspace'
import { cn } from '@renderer/lib/utils'

const letters: Record<GitFileState, string> = {
  modified: 'M',
  added: 'A',
  deleted: 'D',
  renamed: 'R',
  untracked: 'U',
  ignored: '',
  conflicted: '!',
}

const colours: Record<GitFileState, string> = {
  modified: 'text-primary',
  added: 'text-primary',
  renamed: 'text-primary',
  untracked: 'text-primary',
  deleted: 'text-destructive',
  conflicted: 'text-destructive',
  ignored: 'text-muted-foreground',
}

/** The letter of a file's Git state. A letter, not just a colour: it can be read without seeing colours. */
export function GitBadge({ state }: { state: GitFileState }) {
  const { t } = useTranslation()
  const letter = letters[state]
  if (letter === '') return null
  return (
    <span
      className={cn('ml-auto shrink-0 pl-2 font-mono text-xs', colours[state])}
      title={t(`git.state.${state}`)}
      aria-label={t(`git.state.${state}`)}
      data-testid="git-badge"
    >
      {letter}
    </span>
  )
}
