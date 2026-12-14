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
import { validRoleName } from '@shared/role'
import { errorMessageKey } from '@renderer/lib/ipc'
import { RoleAssistantForm } from './role-assistant-form'
import { useExplorerStore } from '@renderer/stores/explorer-store'

export type NameAction =
  | { type: 'create'; kind: 'file' | 'directory'; dir: string }
  | { type: 'rename'; path: string }
  /** A new role in a folder named `roles`. */
  | { type: 'role'; dir: string }
  /** A new role made by the assistant (always in `roles`). */
  | { type: 'assistant' }

/** Asks for a name, for a new file or folder or a rename; stays open and explains when it fails. */
export function NameDialog({
  action,
  onClose,
  onRoleCreated,
  onAssistant,
}: {
  action: NameAction | undefined
  onClose: () => void
  /** Called with the name of a role the dialog (or the assistant) has made. */
  onRoleCreated?: (name: string) => void
  /** When given, a role dialog offers the way over to the assistant. */
  onAssistant?: () => void
}) {
  // An error of this dialog is not kept in the tree after it was closed.
  const close = () => {
    useExplorerStore.getState().clearError()
    onClose()
  }
  return (
    <Dialog open={action !== undefined} onOpenChange={(open) => !open && close()}>
      {action?.type === 'assistant' && (
        <RoleAssistantForm onClose={close} {...(onRoleCreated && { onCreated: onRoleCreated })} />
      )}
      {action && action.type !== 'assistant' && (
        <NameForm
          key={JSON.stringify(action)}
          action={action}
          onClose={close}
          {...(onRoleCreated && { onRoleCreated })}
          {...(onAssistant && { onAssistant })}
        />
      )}
    </Dialog>
  )
}

interface FormProps {
  action: Exclude<NameAction, { type: 'assistant' }>
  onClose: () => void
  onRoleCreated?: (name: string) => void
  onAssistant?: () => void
}

function NameForm(props: FormProps) {
  return <NameFormInner {...props} />
}

function NameFormInner({ action, onClose, onRoleCreated, onAssistant }: FormProps) {
  const { t } = useTranslation()
  const create = useExplorerStore((state) => state.create)
  const rename = useExplorerStore((state) => state.rename)
  const createRole = useExplorerStore((state) => state.createRole)
  const error = useExplorerStore((state) => state.error)
  const clearError = useExplorerStore((state) => state.clearError)

  const currentName = action.type === 'rename' ? (action.path.split('/').pop() ?? '') : ''
  const [name, setName] = useState(currentName)
  const [busy, setBusy] = useState(false)

  const title =
    action.type === 'rename'
      ? t('explorer.dialog.renameTitle')
      : action.type === 'role'
        ? t('explorer.dialog.newRoleTitle')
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
        : action.type === 'role'
          ? await createRole(action.dir, leaf)
          : await rename(action.path, join(parentOf(action.path), leaf))
    setBusy(false)
    if (ok) {
      if (action.type === 'role') onRoleCreated?.(leaf)
      onClose()
    }
  }

  const roleInvalid = action.type === 'role' && name.trim() !== '' && !validRoleName(name.trim())

  const where =
    action.type === 'create' || action.type === 'role'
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
          {action.type === 'role' && (
            <p
              className={`text-xs ${roleInvalid ? 'text-destructive' : 'text-muted-foreground'}`}
              data-testid="role-hint"
            >
              {t('explorer.dialog.roleHint')}
            </p>
          )}
          {error && (
            <p className="text-sm text-destructive" role="alert" data-testid="name-error">
              {t(errorMessageKey(error))}
            </p>
          )}
        </div>
        <DialogFooter>
          {action.type === 'role' && onAssistant && (
            <Button
              type="button"
              variant="outline"
              className="mr-auto"
              onClick={onAssistant}
              data-testid="role-with-assistant"
            >
              {t('explorer.dialog.withAssistant')}
            </Button>
          )}
          <Button type="button" variant="ghost" onClick={onClose}>
            {t('explorer.dialog.cancel')}
          </Button>
          <Button type="submit" disabled={name.trim() === '' || busy || roleInvalid}>
            {action.type === 'rename'
              ? t('explorer.dialog.renameAction')
              : action.type === 'role'
                ? t('explorer.dialog.roleAction')
                : t('explorer.dialog.create')}
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  )
}
