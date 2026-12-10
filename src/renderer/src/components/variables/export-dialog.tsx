import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@renderer/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from '@renderer/components/ui/dialog'
import { unwrap } from '@renderer/lib/ipc'

interface Result {
  readmes: string[]
  html: string[]
  htmlDir: string | undefined
}

/** Writes the documentation of the project: the READMEs of the roles and an HTML overview (M5-02). */
export function ExportDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useTranslation()
  const [readme, setReadme] = useState(true)
  const [html, setHtml] = useState(true)
  const [outDir, setOutDir] = useState('docs/html')
  const [result, setResult] = useState<Result | undefined>()
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState(false)

  const run = async () => {
    setBusy(true)
    setFailed(false)
    setResult(undefined)
    try {
      setResult(
        await unwrap(
          window.playwerk.docs.export({
            readme,
            html,
            ...(html && outDir.trim() !== '' && { outDir: outDir.trim() }),
          }),
        ),
      )
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent data-testid="export-dialog">
        <DialogTitle className="font-display text-lg">{t('docsExport.title')}</DialogTitle>
        <DialogDescription>{t('docsExport.text')}</DialogDescription>
        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            checked={readme}
            onChange={(event) => setReadme(event.target.checked)}
            className="mt-1"
            data-testid="export-readme"
          />
          <span>
            {t('docsExport.readme')}
            <span className="block text-xs text-muted-foreground">
              {t('docsExport.readmeHint')}
            </span>
          </span>
        </label>
        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            checked={html}
            onChange={(event) => setHtml(event.target.checked)}
            className="mt-1"
            data-testid="export-html"
          />
          <span>{t('docsExport.html')}</span>
        </label>
        {html && (
          <label className="flex flex-col gap-1 pl-6 text-sm">
            {t('docsExport.folder')}
            <input
              value={outDir}
              onChange={(event) => setOutDir(event.target.value)}
              className="rounded-md border bg-background px-2 py-1 font-mono text-xs"
              data-testid="export-folder"
            />
          </label>
        )}
        {failed && (
          <p className="text-sm text-destructive" data-testid="export-failed">
            {t('docsExport.failed')}
          </p>
        )}
        {result && (
          <div className="text-sm" data-testid="export-result">
            {result.readmes.length + result.html.length === 0 ? (
              <p>{t('docsExport.upToDate')}</p>
            ) : (
              <ul className="max-h-40 overflow-auto font-mono text-xs">
                {[...result.readmes, ...result.html].map((path) => (
                  <li key={path}>{path}</li>
                ))}
              </ul>
            )}
          </div>
        )}
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            {t('docsExport.close')}
          </Button>
          <Button
            disabled={busy || (!readme && !html)}
            onClick={() => void run()}
            data-testid="export-run"
          >
            {t('docsExport.run')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
