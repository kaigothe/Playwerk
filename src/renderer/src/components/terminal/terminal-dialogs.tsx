import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ShieldAlert } from 'lucide-react'
import { Button } from '@renderer/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from '@renderer/components/ui/dialog'
import { useTerminalStore, type TerminalTab } from '@renderer/stores/terminal-store'

/** The question of a connection: trust a new host key, or the passphrase of a key file. */
export function PromptDialog({ tab }: { tab: TerminalTab }) {
  const { t } = useTranslation()
  const [passphrase, setPassphrase] = useState('')
  const [remember, setRemember] = useState(false)
  const prompt = tab.prompt
  if (!prompt) return null

  const answer = (reply: { accept?: boolean; text?: string; remember?: boolean }) => {
    void window.playwerk.terminal.answer({ promptId: prompt.promptId, ...reply })
    useTerminalStore.getState().patch(tab.key, { prompt: undefined })
    setPassphrase('')
    setRemember(false)
  }

  if (prompt.prompt.kind === 'host-key') {
    const info = prompt.prompt
    return (
      <Dialog open onOpenChange={(open) => !open && answer({ accept: false })}>
        <DialogContent data-testid="host-key-dialog">
          <DialogTitle className="font-display text-lg">{t('terminal.hostKey.title')}</DialogTitle>
          <DialogDescription>
            {t('terminal.hostKey.text', { host: info.host, port: info.port })}
          </DialogDescription>
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
            <dt className="text-muted-foreground">{t('terminal.hostKey.type')}</dt>
            <dd>{info.keyType}</dd>
            <dt className="text-muted-foreground">{t('terminal.hostKey.fingerprint')}</dt>
            <dd className="font-mono break-all" data-testid="host-key-fingerprint">
              {info.fingerprint}
            </dd>
          </dl>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => answer({ accept: false })}
              data-testid="host-key-reject"
            >
              {t('terminal.hostKey.reject')}
            </Button>
            <Button onClick={() => answer({ accept: true })} data-testid="host-key-accept">
              {t('terminal.hostKey.accept')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    )
  }

  const info = prompt.prompt
  return (
    <Dialog open onOpenChange={(open) => !open && answer({})}>
      <DialogContent data-testid="passphrase-dialog">
        <DialogTitle className="font-display text-lg">{t('terminal.passphrase.title')}</DialogTitle>
        <DialogDescription>
          {t('terminal.passphrase.text', { file: info.keyFile })}
        </DialogDescription>
        {info.retry && (
          <p className="text-sm text-destructive" role="alert" data-testid="passphrase-retry">
            {t('terminal.passphrase.retry')}
          </p>
        )}
        <form
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault()
            answer({ text: passphrase, remember: info.canRemember && remember })
          }}
        >
          <input
            type="password"
            autoFocus
            autoComplete="off"
            value={passphrase}
            onChange={(event) => setPassphrase(event.target.value)}
            aria-label={t('terminal.passphrase.label')}
            className="h-9 rounded-md border bg-background px-3 text-sm"
            data-testid="passphrase-input"
          />
          {info.canRemember && (
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={remember}
                onChange={(event) => setRemember(event.target.checked)}
                data-testid="passphrase-remember"
              />
              {t('terminal.passphrase.remember')}
            </label>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => answer({})}>
              {t('terminal.passphrase.skip')}
            </Button>
            <Button type="submit" data-testid="passphrase-submit">
              {t('terminal.passphrase.submit')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/** Before a terminal opens on a protected host. */
export function ProductionDialog() {
  const { t } = useTranslation()
  const confirming = useTerminalStore((state) => state.confirming)
  const open = useTerminalStore((state) => state.open)
  const cancel = useTerminalStore((state) => state.cancelConfirmation)
  if (!confirming) return null
  return (
    <Dialog open onOpenChange={(next) => !next && cancel()}>
      <DialogContent data-testid="production-dialog">
        <DialogTitle className="flex items-center gap-2 font-display text-lg">
          <ShieldAlert className="size-5 text-destructive" aria-hidden />
          {t('terminal.production.title')}
        </DialogTitle>
        <DialogDescription>
          {t('terminal.production.text', { host: confirming.host })}
        </DialogDescription>
        <DialogFooter>
          <Button variant="outline" onClick={cancel}>
            {t('terminal.production.cancel')}
          </Button>
          <Button
            variant="destructive"
            onClick={() => open(confirming.host, confirming.source, confirming.record)}
            data-testid="production-confirm"
          >
            {t('terminal.production.confirm')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
