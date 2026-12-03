import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@renderer/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from '@renderer/components/ui/dialog'
import { errorMessageKey } from '@renderer/lib/ipc'
import { useExplorerStore } from '@renderer/stores/explorer-store'

export type NameAction =
  { type: 'create'; kind: 'file' | 'directory'; dir: string } | { type: 'rename'; path: string }

/** Asks for a name, for a new file or folder or a rename; stays open and explains when it fails. */
export function NameDialog({
  action,
  onClose,
}: {
  action: NameAction | undefined
  onClose: () => void
}) {
  return (
    <Dialog open={action !== undefined} onOpenChange={(open) => !open && onClose()}>
      {action && <NameForm key={JSON.stringify(action)} action={action} onClose={onClose} />}
    </Dialog>
  )
}

function NameForm({ action, onClose }: { action: NameAction; onClose: () => void }) {
  const { t } = useTranslation()
  const create = useExplorerStore((state) => state.create)
  const rename = useExplorerStore((state) => state.rename)
  const error = useExplorerStore((state) => state.error)
  const clearError = useExplorerStore((state) => state.clearError)

  const currentName = action.type === 'rename' ? (action.path.split('/').pop() ?? '') : ''
  const [name, setName] = useState(currentName)
  const [busy, setBusy] = useState(false)

  const title =
    action.type === 'rename'
      ? t('explorer.dialog.renameTitle')
      : action.kind === 'file'
        ? t('explorer.dialog.newFileTitle')
        : t('explorer.dialog.newFolderTitle')

  const parentOf = (path: string) => path.split('/').slice(0, -1).join('/')
  const join = (dir: string, leaf: string) => (dir === '' ? leaf : `${dir}/${leaf}`)

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    const leaf = name.trim()
    if (leaf === '' || busy) return
    setBusy(true)
    const ok =
      action.type === 'create'
        ? await create(join(action.dir, leaf), action.kind)
        : await rename(action.path, join(parentOf(action.path), leaf))
    setBusy(false)
    if (ok) onClose()
  }

  const where =
    action.type === 'create'
      ? action.dir === ''
        ? t('explorer.dialog.createInProject')
        : t('explorer.dialog.createIn', { dir: action.dir })
      : action.path

  return (
    <DialogContent data-testid="name-dialog">
      <DialogTitle className="font-display text-lg">{title}</DialogTitle>
      <DialogDescription className="truncate font-mono text-xs">{where}</DialogDescription>
      <form onSubmit={(event) => void submit(event)} className="flex flex-col gap-4">
        <div className="flex flex-col gap-1">
          <label htmlFor="entry-name" className="text-sm">
            {t('explorer.dialog.nameLabel')}
          </label>
          <input
            id="entry-name"
            autoFocus
            value={name}
            onChange={(event) => {
              setName(event.target.value)
              clearError()
            }}
            onFocus={(event) => {
              // Rename: select the name without its extension, as file managers do.
              if (action.type === 'rename') {
                const dot = currentName.lastIndexOf('.')
                event.target.setSelectionRange(0, dot > 0 ? dot : currentName.length)
              }
            }}
            spellCheck={false}
            className="h-9 rounded-md border bg-background px-3 font-mono text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
          />
          {error && (
            <p className="text-sm text-destructive" role="alert" data-testid="name-error">
              {t(errorMessageKey(error))}
            </p>
          )}
        </div>
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={onClose}>
            {t('explorer.dialog.cancel')}
          </Button>
          <Button type="submit" disabled={name.trim() === '' || busy}>
            {action.type === 'rename'
              ? t('explorer.dialog.renameAction')
              : t('explorer.dialog.create')}
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  )
}
