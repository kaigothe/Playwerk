import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@renderer/components/ui/button'
import { Busy } from '@renderer/components/ui/spinner'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from '@renderer/components/ui/dialog'
import { useVaultStore } from '@renderer/stores/vault-store'

/** The decrypted text of an inline `!vault` value. It is shown, never written into the file. */
export function ShowValueDialog() {
  const { t } = useTranslation()
  const value = useVaultStore((state) => state.value)
  const close = useVaultStore((state) => state.closeValue)
  const result = value?.state === 'done' ? value.result : undefined

  let body
  if (!value || value.state === 'loading') {
    body = <Busy label={t('vault.value.loading')} />
  } else if (result?.status === 'ok') {
    body = (
      <pre
        className="max-h-64 overflow-auto rounded-md bg-muted p-2 font-mono text-xs break-all whitespace-pre-wrap"
        data-testid="vault-value-text"
      >
        {result.text}
      </pre>
    )
  } else {
    body = (
      <p role="alert" className="text-sm text-destructive" data-testid="vault-value-error">
        {t(result?.status === 'wrong-password' ? 'vault.dialog.wrong' : 'vault.value.invalid')}
      </p>
    )
  }

  return (
    <Dialog open={value !== undefined} onOpenChange={(open) => !open && close()}>
      <DialogContent data-testid="vault-value-dialog">
        <DialogTitle className="font-display text-lg">{t('vault.value.title')}</DialogTitle>
        <DialogDescription>{t('vault.value.text')}</DialogDescription>
        {body}
        <DialogFooter>
          <Button variant="outline" onClick={close}>
            {t('vault.value.close')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function EncryptForm() {
  const { t } = useTranslation()
  const status = useVaultStore((state) => state.status)
  const busy = useVaultStore((state) => state.busy)
  const encrypt = useVaultStore((state) => state.encrypt)
  const cancel = useVaultStore((state) => state.cancelEncrypt)
  const ask = useVaultStore((state) => state.ask)
  const unlockedIds = status?.ids.filter((id) => id.unlocked).map((id) => id.id) ?? []
  const [id, setId] = useState(unlockedIds[0] ?? '')
  const [name, setName] = useState('')
  const valid = id !== '' && /^[A-Za-z_][A-Za-z0-9_]*$/.test(name)

  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (valid && !busy) void encrypt(id, name)
  }

  if (unlockedIds.length === 0) {
    return (
      <div className="flex flex-col gap-3">
        <DialogTitle className="font-display text-lg">{t('vault.encrypt.title')}</DialogTitle>
        <DialogDescription>{t('vault.encrypt.noneUnlocked')}</DialogDescription>
        <DialogFooter>
          <Button variant="ghost" onClick={cancel}>
            {t('vault.dialog.cancel')}
          </Button>
          {status?.ids[0] && (
            <Button
              onClick={() => {
                cancel()
                ask(status.ids[0]!.id)
              }}
            >
              {t('editor.unlockButton')}
            </Button>
          )}
        </DialogFooter>
      </div>
    )
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-3">
      <DialogTitle className="font-display text-lg">{t('vault.encrypt.title')}</DialogTitle>
      <DialogDescription>{t('vault.encrypt.text')}</DialogDescription>
      <label className="flex flex-col gap-1 text-sm">
        {t('vault.encrypt.id')}
        <select
          value={id}
          onChange={(event) => setId(event.target.value)}
          className="rounded-md border bg-background px-2 py-1.5"
          data-testid="encrypt-id"
        >
          {unlockedIds.map((candidate) => (
            <option key={candidate} value={candidate}>
              {candidate}
            </option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1 text-sm">
        {t('vault.encrypt.name')}
        <input
          autoFocus
          value={name}
          onChange={(event) => setName(event.target.value)}
          className="rounded-md border bg-background px-2 py-1.5 outline-none focus-visible:ring-[2px] focus-visible:ring-ring/60"
          data-testid="encrypt-name"
        />
      </label>
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={cancel}>
          {t('vault.dialog.cancel')}
        </Button>
        <Button type="submit" disabled={!valid || busy} data-testid="encrypt-submit">
          {t('vault.encrypt.submit')}
        </Button>
      </DialogFooter>
    </form>
  )
}

/** Turns the selected text into `name: !vault |` with the encrypted value. */
export function EncryptValueDialog() {
  const encrypting = useVaultStore((state) => state.encrypting)
  const cancel = useVaultStore((state) => state.cancelEncrypt)
  return (
    <Dialog open={encrypting !== undefined} onOpenChange={(open) => !open && cancel()}>
      <DialogContent data-testid="vault-encrypt-dialog">
        {encrypting !== undefined && <EncryptForm />}
      </DialogContent>
    </Dialog>
  )
}
