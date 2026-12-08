import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { GitRemoteCheck, GitSetupInfo, GitSetupResult, GitSetupStep } from '@shared/git-write'
import { Button } from '@renderer/components/ui/button'
import { Busy } from '@renderer/components/ui/spinner'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from '@renderer/components/ui/dialog'
import { unwrap } from '@renderer/lib/ipc'
import { useExplorerStore } from '@renderer/stores/explorer-store'
import { useGitSetupStore } from '@renderer/stores/git-setup-store'
import { useGitStore } from '@renderer/stores/git-store'
import { useProjectStore } from '@renderer/stores/project-store'
import { IdentityForm } from './identity-form'

type Step = 'repo' | 'remote' | 'summary'

const input = 'rounded-md border bg-background px-2 py-1 text-sm'

/** The assistant in three steps: create the repository, connect a remote (optional), summary. */
export function SetupAssistant() {
  const open = useGitSetupStore((state) => state.open)
  const startAt = useGitSetupStore((state) => state.startAt)
  // Mounted anew for every opening, so each one starts with empty answers.
  return open ? <Wizard startAt={startAt} /> : null
}

function Wizard({ startAt }: { startAt: Step }) {
  const { t } = useTranslation()
  const close = useGitSetupStore((state) => state.close)
  const project = useProjectStore((state) => state.project)
  const [info, setInfo] = useState<GitSetupInfo | undefined>()
  const [step, setStep] = useState<Step>(startAt)
  const [branch, setBranch] = useState('main')
  const [message, setMessage] = useState(t('gitView.setup.firstMessage'))
  const [gitignore, setGitignore] = useState(true)
  const [hook, setHook] = useState(true)
  const [result, setResult] = useState<GitSetupResult | undefined>()
  const [name, setName] = useState('origin')
  const [url, setUrl] = useState('')
  const [pullRebase, setPullRebase] = useState(true)
  const [check, setCheck] = useState<GitRemoteCheck | undefined>()
  const [connected, setConnected] = useState<{ published: boolean; url: string } | undefined>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | undefined>()

  const loadInfo = async () => {
    const next = await unwrap(window.playwerk.git.setupInfo())
    setInfo(next)
    setBranch(next.branch ?? next.defaultBranch)
    return next
  }

  useEffect(() => {
    let live = true
    unwrap(window.playwerk.git.setupInfo()).then(
      (next) => {
        if (!live) return
        setInfo(next)
        setBranch(next.branch ?? next.defaultBranch)
      },
      () => live && setError(t('gitView.setup.failedInfo')),
    )
    return () => {
      live = false
    }
  }, [t])

  const refresh = async () => {
    await Promise.all([useExplorerStore.getState().refresh(), useGitStore.getState().load()])
  }
  const guard = async (job: () => Promise<void>) => {
    setBusy(true)
    setError(undefined)
    try {
      await job()
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure))
    } finally {
      setBusy(false)
    }
  }

  const needsIdentity = info !== undefined && (!info.identity.name || !info.identity.email)
  const setup = () =>
    guard(async () => {
      const answer = await unwrap(window.playwerk.git.setup({ branch, message, gitignore, hook }))
      setResult(answer)
      await refresh()
      if (answer.status === 'done') {
        await loadInfo()
        setStep('remote')
      }
    })
  const checkUrl = () =>
    guard(async () => {
      setCheck(await unwrap(window.playwerk.git.checkRemote({ url })))
    })
  const connect = (publish: boolean) =>
    guard(async () => {
      setConnected(
        await unwrap(window.playwerk.git.connectRemote({ name, url, publish, pullRebase })),
      )
      await refresh()
      setStep('summary')
    })

  const stepName = (each: GitSetupStep) => t(`gitView.setup.steps.${each}`)
  const done = result?.steps ?? []

  return (
    <Dialog open onOpenChange={(next) => !next && close()}>
      <DialogContent data-testid="git-setup-dialog" className="max-w-xl">
        <DialogTitle className="font-display text-lg">{t('gitView.setup.title')}</DialogTitle>
        <DialogDescription>{t(`gitView.setup.intro.${step}`)}</DialogDescription>

        {step === 'repo' && info && (
          <div className="flex flex-col gap-3 text-sm">
            <p>
              <span className="text-muted-foreground">{t('gitView.setup.folder')}</span>{' '}
              <span className="font-mono" data-testid="setup-folder">
                {project?.path}
              </span>
            </p>
            <label className="flex flex-col gap-1">
              {t('gitView.setup.branch')}
              <input
                value={branch}
                onChange={(event) => setBranch(event.target.value)}
                className={input}
                data-testid="setup-branch"
              />
            </label>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={gitignore}
                onChange={(event) => setGitignore(event.target.checked)}
                data-testid="setup-gitignore"
              />
              {t('gitView.setup.gitignore')}
            </label>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={hook}
                onChange={(event) => setHook(event.target.checked)}
                data-testid="setup-hook"
              />
              {t('gitView.setup.hook')}
            </label>
            <label className="flex flex-col gap-1">
              {t('gitView.setup.message')}
              <input
                value={message}
                onChange={(event) => setMessage(event.target.value)}
                className={input}
                data-testid="setup-message"
              />
            </label>
            {needsIdentity ? (
              <IdentityForm onDone={() => void loadInfo()} />
            ) : (
              <p className="text-muted-foreground" data-testid="setup-identity">
                {t('gitView.setup.identity', {
                  name: info.identity.name,
                  email: info.identity.email,
                })}
              </p>
            )}
            {result?.status === 'secrets' && (
              <div className="rounded-md border border-destructive p-2" data-testid="setup-secrets">
                <p>{t('gitView.setup.secrets', { count: result.findings.length })}</p>
                <ul className="mt-1 list-disc pl-5">
                  {result.findings.slice(0, 20).map((finding) => (
                    <li key={`${finding.path}:${finding.line}:${finding.rule}`}>
                      {finding.path}:{finding.line} – {finding.message}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {result?.status === 'failed' && (
              <div className="rounded-md border border-destructive p-2" data-testid="setup-failed">
                <p>{t('gitView.setup.failedAt', { step: stepName(result.failed) })}</p>
                <p className="text-destructive">{result.message}</p>
                {done.length > 0 && (
                  <p className="mt-1 text-muted-foreground">
                    {t('gitView.setup.alreadyDone', { steps: done.map(stepName).join(', ') })}
                  </p>
                )}
              </div>
            )}
          </div>
        )}

        {step === 'remote' && (
          <div className="flex flex-col gap-3 text-sm">
            <label className="flex flex-col gap-1">
              {t('gitView.setup.remoteName')}
              <input
                value={name}
                onChange={(event) => setName(event.target.value)}
                className={input}
                data-testid="setup-remote-name"
              />
            </label>
            <label className="flex flex-col gap-1">
              {t('gitView.setup.remoteUrl')}
              <input
                value={url}
                onChange={(event) => {
                  setUrl(event.target.value)
                  setCheck(undefined)
                }}
                placeholder="git@github.com:name/repository.git"
                className={input}
                data-testid="setup-remote-url"
              />
            </label>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={pullRebase}
                onChange={(event) => setPullRebase(event.target.checked)}
              />
              {t('gitView.setup.pullRebase')}
            </label>
            {check?.state === 'empty' && (
              <p data-testid="setup-check-empty">{t('gitView.setup.checkEmpty')}</p>
            )}
            {check?.state === 'content' && (
              <p data-testid="setup-check-content">{t('gitView.setup.checkContent')}</p>
            )}
            {check?.state === 'unreachable' && (
              <p className="text-destructive" data-testid="setup-check-unreachable">
                {t(`gitView.setup.reason.${check.code}`, { defaultValue: '' })} {check.message}
              </p>
            )}
          </div>
        )}

        {step === 'summary' && (
          <ul className="list-disc pl-5 text-sm" data-testid="setup-summary">
            {done.map((each) => (
              <li key={each}>{stepName(each)}</li>
            ))}
            {result?.status === 'done' && result.hookNote && (
              <li>{t('gitView.setup.hookNote', { note: result.hookNote })}</li>
            )}
            {connected ? (
              <>
                <li>{t('gitView.setup.connected', { url: connected.url })}</li>
                {connected.published && <li>{t('gitView.setup.published')}</li>}
              </>
            ) : (
              <li>{t('gitView.setup.later')}</li>
            )}
          </ul>
        )}

        {error && (
          <p className="text-sm text-destructive" data-testid="setup-error">
            {error}
          </p>
        )}
        {busy && <Busy label={t('gitView.setup.working')} />}

        <DialogFooter>
          {step === 'repo' && (
            <>
              <Button variant="ghost" onClick={close}>
                {t('gitView.branch.cancel')}
              </Button>
              <Button
                disabled={
                  busy || !info || needsIdentity || branch.trim() === '' || message.trim() === ''
                }
                data-testid="setup-run"
                onClick={() => void setup()}
              >
                {result?.status === 'secrets' || result?.status === 'failed'
                  ? t('gitView.setup.retry')
                  : t('gitView.setup.create')}
              </Button>
            </>
          )}
          {step === 'remote' && (
            <>
              <Button variant="ghost" data-testid="setup-later" onClick={() => setStep('summary')}>
                {t('gitView.setup.skip')}
              </Button>
              <Button
                variant="outline"
                disabled={busy || url.trim() === ''}
                data-testid="setup-check"
                onClick={() => void checkUrl()}
              >
                {t('gitView.setup.check')}
              </Button>
              {check?.state === 'content' ? (
                <Button
                  disabled={busy}
                  data-testid="setup-connect-only"
                  onClick={() => void connect(false)}
                >
                  {t('gitView.setup.connectOnly')}
                </Button>
              ) : (
                <Button
                  disabled={busy || check?.state !== 'empty'}
                  data-testid="setup-connect"
                  onClick={() => void connect(true)}
                >
                  {t('gitView.setup.connectUpload')}
                </Button>
              )}
            </>
          )}
          {step === 'summary' && (
            <Button data-testid="setup-close" onClick={close}>
              {t('gitView.branch.close')}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
