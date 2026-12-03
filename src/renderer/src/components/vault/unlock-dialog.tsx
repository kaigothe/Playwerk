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
import { useVaultStore } from '@renderer/stores/vault-store'

function UnlockForm({ id }: { id: string }) {
  const { t } = useTranslation()
  const [password, setPassword] = useState('')
  const [remember, setRemember] = useState(true)
  const storage = useVaultStore((state) => state.status?.storage)
  const wrong = useVaultStore((state) => state.wrongPassword)
  const busy = useVaultStore((state) => state.busy)
  const unlock = useVaultStore((state) => state.unlock)
  const cancel = useVaultStore((state) => state.cancel)
  const canRemember = storage !== 'session-only'

  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (password.length === 0 || busy) return
    void unlock(id, password, canRemember && remember).then((taken) => {
      // The password leaves the window with the call; do not keep it in a field.
      if (taken) setPassword('')
    })
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-3">
      <DialogTitle className="font-display text-lg">{t('vault.dialog.title', { id })}</DialogTitle>
      <DialogDescription>{t('vault.dialog.text', { id })}</DialogDescription>
      <label className="flex flex-col gap-1 text-sm">
        {t('vault.dialog.password')}
        <input
          type="password"
          autoFocus
          autoComplete="off"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          className="rounded-md border bg-background px-2 py-1.5 outline-none focus-visible:ring-[2px] focus-visible:ring-ring/60"
          data-testid="vault-password"
        />
      </label>
      {wrong && (
        <p role="alert" className="text-sm text-destructive" data-testid="vault-wrong">
          {t('vault.dialog.wrong')}
        </p>
      )}
      {canRemember ? (
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={remember}
            onChange={(event) => setRemember(event.target.checked)}
            data-testid="vault-remember"
          />
          {t('vault.dialog.remember')}
        </label>
      ) : (
        <p className="text-xs text-muted-foreground" data-testid="vault-session-only">
          {t('vault.dialog.sessionOnly')}
        </p>
      )}
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={cancel}>
          {t('vault.dialog.cancel')}
        </Button>
        <Button type="submit" disabled={password.length === 0 || busy} data-testid="vault-submit">
          {t('vault.dialog.unlock')}
        </Button>
      </DialogFooter>
    </form>
  )
}

/** Asks for the password of one vault ID. */
export function UnlockDialog() {
  const unlocking = useVaultStore((state) => state.unlocking)
  const cancel = useVaultStore((state) => state.cancel)
  return (
    <Dialog open={unlocking !== undefined} onOpenChange={(open) => !open && cancel()}>
      <DialogContent data-testid="vault-dialog">
        {unlocking !== undefined && <UnlockForm key={unlocking} id={unlocking} />}
      </DialogContent>
    </Dialog>
  )
}
