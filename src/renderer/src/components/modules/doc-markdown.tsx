import { useEffect, useRef } from 'react'
import { renderDocMarkdown } from '@renderer/editor/doc-render'
import { cn } from '@renderer/lib/utils'

/** Markdown of the documentation as safe text (nothing in it runs; only https links, which open in the browser). */
export function DocMarkdown({ markdown, className }: { markdown: string; className?: string }) {
  const container = useRef<HTMLDivElement>(null)
  useEffect(() => {
    container.current?.replaceChildren(
      renderDocMarkdown(markdown, (url) => void window.playwerk.shell.openExternal({ url })),
    )
  }, [markdown])
  return <div ref={container} className={cn('pw-doc text-sm', className)} />
}
