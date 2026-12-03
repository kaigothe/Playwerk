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
import { errorMessageKey, IpcCallError, unwrap } from '@renderer/lib/ipc'
import { useProjectStore } from '@renderer/stores/project-store'
import type { IpcErrorCode } from '@shared/ipc/contract'

// The same rules as in the main process (src/main/project/create.ts), which checks again.
const PROJECT_NAME = /^[A-Za-z0-9][A-Za-z0-9._ -]{0,99}$/
const ROLE_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,99}$/

const inputClass =
  'h-9 rounded-md border bg-background px-3 font-mono text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50'

/** Asks for a project name, a place and the name of the first role, then creates the project. */
export function CreateProjectDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      {open && <CreateForm onClose={onClose} />}
    </Dialog>
  )
}

function CreateForm({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation()
  const create = useProjectStore((state) => state.create)
  const [name, setName] = useState('')
  const [role, setRole] = useState('')
  const [parent, setParent] = useState<string | null>(null)
  const [error, setError] = useState<IpcErrorCode | undefined>()
  const [busy, setBusy] = useState(false)

  const nameOk = PROJECT_NAME.test(name.trim()) && !/[ .]$/.test(name.trim())
  const roleOk = ROLE_NAME.test(role.trim())
  const ready = nameOk && roleOk && parent !== null && !busy

  const choose = async () => {
    try {
      const folder = await unwrap(window.playwerk.project.chooseParent())
      if (folder) setParent(folder)
    } catch (failure) {
      console.error('Could not choose the folder', failure)
      setError(failure instanceof IpcCallError ? failure.code : 'internal')
    }
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (!ready || parent === null) return
    setBusy(true)
    const failure = await create({ parent, name: name.trim(), role: role.trim() })
    setBusy(false)
    if (failure === undefined) onClose()
    else if (failure !== 'cancelled') setError(failure)
  }

  return (
    <DialogContent data-testid="create-project-dialog">
      <DialogTitle className="font-display text-lg">{t('project.create.title')}</DialogTitle>
      <DialogDescription>{t('project.create.description')}</DialogDescription>
      <form onSubmit={(event) => void submit(event)} className="flex flex-col gap-4">
        <div className="flex flex-col gap-1">
          <label htmlFor="project-name" className="text-sm">
            {t('project.create.name')}
          </label>
          <input
            id="project-name"
            autoFocus
            value={name}
            onChange={(event) => {
              setName(event.target.value)
              setError(undefined)
            }}
            spellCheck={false}
            className={inputClass}
          />
          {name.trim() !== '' && !nameOk && (
            <p className="text-sm text-destructive" role="alert">
              {t('project.create.invalidName')}
            </p>
          )}
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor="role-name" className="text-sm">
            {t('project.create.role')}
          </label>
          <input
            id="role-name"
            value={role}
            onChange={(event) => {
              setRole(event.target.value)
              setError(undefined)
            }}
            spellCheck={false}
            className={inputClass}
          />
          {role.trim() !== '' && !roleOk && (
            <p className="text-sm text-destructive" role="alert">
              {t('project.create.invalidRole')}
            </p>
          )}
        </div>
        <div className="flex flex-col gap-1">
          <span className="text-sm">{t('project.create.parent')}</span>
          <div className="flex items-center gap-2">
            <span
              className="min-w-0 flex-1 truncate font-mono text-xs text-muted-foreground"
              title={parent ?? undefined}
              data-testid="create-parent"
            >
              {parent ?? t('project.create.noParent')}
            </span>
            <Button type="button" variant="outline" size="sm" onClick={() => void choose()}>
              {t('project.create.choose')}
            </Button>
          </div>
        </div>
        {error && (
          <p className="text-sm text-destructive" role="alert" data-testid="create-error">
            {error === 'unavailable' ? t('project.create.unavailable') : t(errorMessageKey(error))}
          </p>
        )}
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={onClose}>
            {t('project.create.cancel')}
          </Button>
          <Button type="submit" disabled={!ready}>
            {t('project.create.submit')}
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  )
}
