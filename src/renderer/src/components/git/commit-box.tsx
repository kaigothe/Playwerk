import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@renderer/components/ui/button'
import { unwrap } from '@renderer/lib/ipc'
import { useEditorStore } from '@renderer/stores/editor-store'
import { useGitStore, type CommitFailure } from '@renderer/stores/git-store'
import { useExplorerStore } from '@renderer/stores/explorer-store'

const SUMMARY_HINT = 72

/** Name and e-mail, when Git does not know who is committing. */
function IdentityForm({ onDone }: { onDone: () => void }) {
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

/** Summary, description and the commit button under the list of changes. */
export function CommitBox() {
  const { t } = useTranslation()
  const branch = useExplorerStore((state) => state.git?.branch)
  const changes = useGitStore((state) => state.changes)
  const unchecked = useGitStore((state) => state.unchecked)
  const findings = useGitStore((state) => state.findings)
  const head = useGitStore((state) => state.head)
  const committed = useGitStore((state) => state.committed)
  const scan = useGitStore((state) => state.scan)
  const commit = useGitStore((state) => state.commit)
  const undoCommit = useGitStore((state) => state.undoCommit)
  const clearCommitted = useGitStore((state) => state.clearCommitted)
  const tabs = useEditorStore((state) => state.tabs)
  const save = useEditorStore((state) => state.save)

  const [subject, setSubject] = useState('')
  const [body, setBody] = useState('')
  const [amend, setAmend] = useState(false)
  // The confirmation counts for the findings it was given for; other findings ask again.
  const [forcedFor, setForcedFor] = useState<string | undefined>()
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<CommitFailure | undefined>()

  const checked = useMemo(
    () => changes.filter((change) => !unchecked[change.path]),
    [changes, unchecked],
  )
  // The scanner looks at what is ticked, a moment after the ticks stop changing.
  useEffect(() => {
    const timer = setTimeout(() => void scan(), 250)
    return () => clearTimeout(timer)
  }, [checked, scan])

  const unsaved = tabs.filter(
    (tab) => tab.dirty && checked.some((change) => change.path === tab.path),
  )
  const secrets = findings ?? []
  const findingKey = secrets
    .map((finding) => `${finding.path}:${finding.line}:${finding.rule}`)
    .join('|')
  const force = forcedFor === findingKey
  const canAmend = head?.commit !== undefined && (head.commit.unpushed || !head.hasUpstream)
  const blocked =
    busy ||
    subject.trim() === '' ||
    (checked.length === 0 && !amend) ||
    (secrets.length > 0 && !force)

  const ticked = (value: boolean) => {
    setAmend(value)
    if (value && head?.commit) {
      setSubject(head.commit.subject)
      setBody(head.commit.body)
    }
  }

  const run = async (saveFirst: boolean) => {
    setBusy(true)
    setFailure(undefined)
    if (saveFirst) for (const tab of unsaved) await save(tab.id)
    const failed = await commit({ subject, body, amend })
    setBusy(false)
    if (failed) return setFailure(failed)
    setSubject('')
    setBody('')
    setAmend(false)
    setForcedFor(undefined)
  }

  return (
    <div className="flex flex-col gap-2 border-t p-3" data-testid="commit-box">
      <input
        value={subject}
        onChange={(event) => setSubject(event.target.value)}
        placeholder={t('gitView.commit.summary')}
        aria-label={t('gitView.commit.summary')}
        data-testid="commit-summary"
        className="rounded-md border bg-background px-2 py-1 text-sm"
      />
      {subject.length > SUMMARY_HINT && (
        <p className="text-xs text-warning" data-testid="commit-long">
          {t('gitView.commit.long', { count: subject.length })}
        </p>
      )}
      <textarea
        value={body}
        onChange={(event) => setBody(event.target.value)}
        placeholder={t('gitView.commit.description')}
        aria-label={t('gitView.commit.description')}
        rows={3}
        data-testid="commit-body"
        className="rounded-md border bg-background px-2 py-1 text-sm"
      />
      {canAmend && (
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={amend}
            onChange={(event) => ticked(event.target.checked)}
            data-testid="commit-amend"
          />
          {t('gitView.commit.amend')}
        </label>
      )}

      {secrets.length > 0 && (
        <div
          className="rounded-md border border-destructive/50 p-2 text-sm"
          data-testid="commit-secrets"
        >
          <p className="font-medium">{t('gitView.commit.secrets', { count: secrets.length })}</p>
          <ul className="mt-1 max-h-24 overflow-auto font-mono text-xs">
            {secrets.map((finding) => (
              <li key={`${finding.path}:${finding.line}:${finding.rule}`}>
                {finding.path}:{finding.line} · {finding.message}
              </li>
            ))}
          </ul>
          <label className="mt-2 flex items-center gap-2">
            <input
              type="checkbox"
              checked={force}
              onChange={(event) => setForcedFor(event.target.checked ? findingKey : undefined)}
              data-testid="commit-force"
            />
            {t('gitView.commit.force')}
          </label>
        </div>
      )}

      {unsaved.length > 0 && (
        <p className="text-sm text-warning" data-testid="commit-unsaved">
          {t('gitView.commit.unsaved', { count: unsaved.length })}
        </p>
      )}
      {failure?.code === 'no-identity' && <IdentityForm onDone={() => setFailure(undefined)} />}
      {failure && failure.code !== 'no-identity' && (
        <div
          className="text-sm text-destructive"
          data-testid="commit-error"
          data-code={failure.code}
        >
          <p>
            {t(`gitView.commit.error.${failure.code}`, {
              defaultValue: t('gitView.commit.error.unknown'),
            })}
          </p>
          <pre className="mt-1 max-h-24 overflow-auto text-xs whitespace-pre-wrap">
            {failure.message}
          </pre>
        </div>
      )}

      <div className="flex gap-2">
        <Button
          className="flex-1"
          disabled={blocked}
          onClick={() => void run(false)}
          data-testid="commit-button"
        >
          {t('gitView.commit.button', { branch: branch ?? '' })}
        </Button>
        {unsaved.length > 0 && (
          <Button
            variant="outline"
            disabled={blocked}
            onClick={() => void run(true)}
            data-testid="commit-save-first"
          >
            {t('gitView.commit.saveAndCommit')}
          </Button>
        )}
      </div>

      {committed && (
        <p className="flex items-center gap-2 text-sm" data-testid="commit-done">
          <span className="flex-1 truncate">
            {t('gitView.commit.done', { subject: committed.subject })}
          </span>
          {(head?.commit?.unpushed || !head?.hasUpstream) && (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => void undoCommit()}
              data-testid="commit-undo"
            >
              {t('gitView.commit.undo')}
            </Button>
          )}
          <Button
            size="sm"
            variant="ghost"
            onClick={clearCommitted}
            aria-label={t('gitView.commit.dismiss')}
          >
            ×
          </Button>
        </p>
      )}
    </div>
  )
}
