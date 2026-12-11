import { useState, type ReactNode } from 'react'
import { useSettingsStore } from '@renderer/stores/settings-store'
import { DocMarkdown } from '@renderer/components/modules/doc-markdown'
import { termText, type TermId } from './content'

/**
 * A word with an explanation in everyday language. Without the learning mode it is just the word;
 * with it, the word is underlined and a click shows the explanation.
 */
export function Term({ id, children }: { id: TermId; children: ReactNode }) {
  const settings = useSettingsStore((state) => state.settings)
  const [open, setOpen] = useState(false)
  if (settings?.learnMode !== true) return <>{children}</>
  return (
    <span className="relative inline-block">
      <button
        type="button"
        data-testid={`term-${id}`}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="cursor-help underline decoration-dotted underline-offset-2"
      >
        {children}
      </button>
      {open && (
        <span
          role="note"
          data-testid={`term-${id}-text`}
          className="absolute top-full left-0 z-30 mt-1 block w-72 rounded-md border bg-popover p-3 text-xs font-normal text-popover-foreground shadow-md"
        >
          <DocMarkdown markdown={termText(settings.language, id)} />
        </span>
      )}
    </span>
  )
}
