import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@renderer/components/ui/button'
import { unwrap } from '@renderer/lib/ipc'

/** Name and e-mail, when Git does not know who is committing. */
export function IdentityForm({ onDone }: { onDone: () => void }) {
  const { t } = useTranslation()
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [scope, setScope] = useState<'global' | 'local'>('global')
  const [error, setError] = useState(false)
  const save = () => {
    setError(false)
    unwrap(window.playwerk.git.setIdentity({ name, email, scope })).then(onDone, () =>
      setError(true),
    )
  }
  return (
    <div className="flex flex-col gap-2 rounded-md border p-2 text-sm" data-testid="identity-form">
      <p>{t('gitView.commit.identity')}</p>
      <input
        value={name}
        onChange={(event) => setName(event.target.value)}
        placeholder={t('gitView.commit.identityName')}
        aria-label={t('gitView.commit.identityName')}
        data-testid="identity-name"
        className="rounded-md border bg-background px-2 py-1"
      />
      <input
        value={email}
        onChange={(event) => setEmail(event.target.value)}
        placeholder={t('gitView.commit.identityEmail')}
        aria-label={t('gitView.commit.identityEmail')}
        data-testid="identity-email"
        className="rounded-md border bg-background px-2 py-1"
      />
      <select
        value={scope}
        onChange={(event) => setScope(event.target.value as 'global' | 'local')}
        aria-label={t('gitView.commit.identityScope')}
        data-testid="identity-scope"
        className="rounded-md border bg-background px-2 py-1"
      >
        <option value="global">{t('gitView.commit.identityGlobal')}</option>
        <option value="local">{t('gitView.commit.identityLocal')}</option>
      </select>
      {error && <p className="text-destructive">{t('gitView.commit.identityInvalid')}</p>}
      <Button
        size="sm"
        onClick={save}
        disabled={name.trim() === '' || email.trim() === ''}
        data-testid="identity-save"
      >
        {t('gitView.commit.identitySave')}
      </Button>
    </div>
  )
}
