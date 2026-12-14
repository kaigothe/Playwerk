import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@renderer/components/ui/button'
import {
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from '@renderer/components/ui/dialog'
import { errorMessageKey, IpcCallError, unwrap } from '@renderer/lib/ipc'
import { useExplorerStore } from '@renderer/stores/explorer-store'
import {
  checkRequest,
  generateRole,
  namingWarnings,
  PLATFORMS,
  VARIABLE_TYPES,
  type RoleProblem,
  type RoleRequest,
  type RoleVariableInput,
} from '@shared/role-assistant'

const emptyVariable = (): RoleVariableInput => ({
  name: '',
  description: '',
  type: 'str',
  default: '',
  required: false,
})

const input =
  'h-9 rounded-md border bg-background px-3 text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50'

/** The role assistant (M5-03): a few answers, a preview of every file, then the role is created. */
export function RoleAssistantForm({
  onClose,
  onCreated,
}: {
  onClose: () => void
  /** Called with the name of the new role. */
  onCreated?: (name: string) => void
}) {
  const { t, i18n } = useTranslation()
  const [request, setRequest] = useState<RoleRequest>({
    name: '',
    purpose: '',
    platforms: ['Debian', 'Ubuntu'],
    variables: [],
    molecule: false,
    author: '',
  })
  const [docker, setDocker] = useState(false)
  const [step, setStep] = useState<'form' | 'preview'>('form')
  const [shown, setShown] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | undefined>()

  useEffect(() => {
    void unwrap(window.playwerk.roles.dockerAvailable())
      .then(setDocker)
      .catch(() => setDocker(false))
  }, [])

  const problems = useMemo(() => checkRequest(request), [request])
  const warnings = useMemo(() => namingWarnings(request), [request])
  const files = useMemo(
    () =>
      step === 'preview' && problems.length === 0
        ? generateRole(request, i18n.language === 'en' ? 'en' : 'de')
        : [],
    [step, problems, request, i18n.language],
  )

  const text = (problem: RoleProblem): string => {
    if (problem.field === 'name') return t('roleAssistant.problem.name')
    if (problem.field === 'purpose')
      return t(
        problem.code === 'long'
          ? 'roleAssistant.problem.purposeLong'
          : 'roleAssistant.problem.purposeMultiline',
      )
    const n = problem.index + 1
    switch (problem.code) {
      case 'name':
        return t('roleAssistant.problem.varName', { n })
      case 'duplicate':
        return t('roleAssistant.problem.varDuplicate', { n })
      case 'default':
        return t('roleAssistant.problem.varDefault', { n })
      case 'description':
        return t('roleAssistant.problem.varDescription', { n })
    }
  }
  // The name is not an error while it is still empty: the button just stays off.
  const visible = problems.filter((problem) => !(problem.field === 'name' && request.name === ''))

  const patch = (change: Partial<RoleRequest>) => {
    setRequest((current) => ({ ...current, ...change }))
    setError(undefined)
  }
  const patchVariable = (index: number, change: Partial<RoleVariableInput>) =>
    patch({ variables: request.variables.map((v, i) => (i === index ? { ...v, ...change } : v)) })

  const create = async () => {
    setBusy(true)
    try {
      await unwrap(window.playwerk.roles.create(request))
      const store = useExplorerStore.getState()
      await store.refresh()
      // Show the new role: its folder open, the role chosen.
      if (!useExplorerStore.getState().expanded['roles']) await store.toggle('roles')
      store.select(`roles/${request.name}`)
      onCreated?.(request.name)
      onClose()
    } catch (failure) {
      setError(t(errorMessageKey(failure instanceof IpcCallError ? failure.code : 'internal')))
      setBusy(false)
    }
  }

  return (
    <DialogContent data-testid="role-assistant" className="max-h-[90vh] max-w-2xl overflow-y-auto">
      <DialogTitle className="font-display text-lg">{t('roleAssistant.title')}</DialogTitle>
      <DialogDescription>
        {step === 'form' ? t('roleAssistant.intro') : t('roleAssistant.previewIntro')}
      </DialogDescription>

      {step === 'form' ? (
        <div className="flex flex-col gap-4">
          <label className="flex flex-col gap-1 text-sm">
            {t('roleAssistant.name')}
            <input
              data-testid="ra-name"
              autoFocus
              spellCheck={false}
              value={request.name}
              onChange={(e) => patch({ name: e.target.value.trim() })}
              className={`${input} font-mono`}
            />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            {t('roleAssistant.purpose')}
            <input
              data-testid="ra-purpose"
              value={request.purpose}
              onChange={(e) => patch({ purpose: e.target.value })}
              className={input}
            />
          </label>
          <fieldset className="flex flex-wrap gap-3 text-sm">
            <legend className="mb-1">{t('roleAssistant.platforms')}</legend>
            {PLATFORMS.map((platform) => (
              <label key={platform} className="flex items-center gap-1">
                <input
                  type="checkbox"
                  checked={request.platforms.includes(platform)}
                  onChange={(e) =>
                    patch({
                      platforms: e.target.checked
                        ? [...request.platforms, platform]
                        : request.platforms.filter((p) => p !== platform),
                    })
                  }
                />
                {platform}
              </label>
            ))}
          </fieldset>
          <fieldset className="flex flex-col gap-3">
            <legend className="mb-1 text-sm">{t('roleAssistant.variables')}</legend>
            {request.variables.map((variable, index) => (
              <div
                key={index}
                className="grid grid-cols-[1fr_7rem_1fr_auto] items-end gap-2 rounded-md border p-2 text-xs"
                data-testid={`ra-variable-${index}`}
              >
                <label className="flex flex-col gap-1">
                  {t('roleAssistant.varName')}
                  <input
                    data-testid={`ra-var-name-${index}`}
                    spellCheck={false}
                    value={variable.name}
                    onChange={(e) => patchVariable(index, { name: e.target.value.trim() })}
                    className={`${input} font-mono`}
                  />
                </label>
                <label className="flex flex-col gap-1">
                  {t('roleAssistant.varType')}
                  <select
                    data-testid={`ra-var-type-${index}`}
                    value={variable.type}
                    onChange={(e) =>
                      patchVariable(index, { type: e.target.value as RoleVariableInput['type'] })
                    }
                    className={input}
                  >
                    {VARIABLE_TYPES.map((type) => (
                      <option key={type}>{type}</option>
                    ))}
                  </select>
                </label>
                <label className="flex flex-col gap-1">
                  {t('roleAssistant.varDefault')}
                  <input
                    data-testid={`ra-var-default-${index}`}
                    spellCheck={false}
                    disabled={variable.required}
                    value={variable.default}
                    onChange={(e) => patchVariable(index, { default: e.target.value })}
                    className={`${input} font-mono`}
                  />
                </label>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() =>
                    patch({ variables: request.variables.filter((_, i) => i !== index) })
                  }
                >
                  {t('roleAssistant.removeVariable')}
                </Button>
                <label className="col-span-3 flex flex-col gap-1">
                  {t('roleAssistant.varDescription')}
                  <input
                    data-testid={`ra-var-description-${index}`}
                    value={variable.description}
                    onChange={(e) => patchVariable(index, { description: e.target.value })}
                    className={input}
                  />
                </label>
                <label className="flex items-center gap-1">
                  <input
                    type="checkbox"
                    checked={variable.required}
                    onChange={(e) => patchVariable(index, { required: e.target.checked })}
                  />
                  {t('roleAssistant.varRequired')}
                </label>
                {warnings.includes(index) && (
                  <p
                    className="col-span-4 text-muted-foreground"
                    data-testid={`ra-prefix-${index}`}
                  >
                    {t('roleAssistant.prefixWarning', {
                      name: variable.name,
                      prefix: `${request.name}_`,
                    })}
                  </p>
                )}
              </div>
            ))}
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="self-start"
              data-testid="ra-add-variable"
              onClick={() => patch({ variables: [...request.variables, emptyVariable()] })}
            >
              {t('roleAssistant.addVariable')}
            </Button>
          </fieldset>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              data-testid="ra-molecule"
              disabled={!docker}
              checked={request.molecule && docker}
              onChange={(e) => patch({ molecule: e.target.checked })}
            />
            {t('roleAssistant.molecule')}
          </label>
          {!docker && (
            <p className="-mt-3 text-xs text-muted-foreground">
              {t('roleAssistant.moleculeMissing')}
            </p>
          )}
          {visible.length > 0 && (
            <ul className="text-sm text-destructive" role="alert" data-testid="ra-problems">
              {visible.map((problem, i) => (
                <li key={i}>{text(problem)}</li>
              ))}
            </ul>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-[14rem_1fr] gap-3" data-testid="ra-preview">
          <ul className="flex flex-col gap-1 overflow-auto text-xs">
            {files.map((file, index) => (
              <li key={file.path}>
                <button
                  type="button"
                  data-testid={`ra-file-${index}`}
                  onClick={() => setShown(index)}
                  className={`w-full truncate rounded px-2 py-1 text-left font-mono ${index === shown ? 'bg-accent' : ''}`}
                >
                  {file.path.replace(`roles/${request.name}/`, '')}
                </button>
              </li>
            ))}
          </ul>
          <pre
            className="max-h-80 overflow-auto rounded-md border bg-muted/30 p-2 font-mono text-xs"
            data-testid="ra-file-content"
          >
            {files[shown]?.content || ' '}
          </pre>
        </div>
      )}

      {error && (
        <p className="text-sm text-destructive" role="alert" data-testid="ra-error">
          {error}
        </p>
      )}
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onClose}>
          {t('roleAssistant.cancel')}
        </Button>
        {step === 'preview' ? (
          <>
            <Button type="button" variant="outline" onClick={() => setStep('form')}>
              {t('roleAssistant.back')}
            </Button>
            <Button
              type="button"
              data-testid="ra-create"
              disabled={busy}
              onClick={() => void create()}
            >
              {t('roleAssistant.create')}
            </Button>
          </>
        ) : (
          <Button
            type="button"
            data-testid="ra-next"
            disabled={request.name === '' || problems.length > 0}
            onClick={() => {
              setShown(0)
              setStep('preview')
            }}
          >
            {t('roleAssistant.next')}
          </Button>
        )}
      </DialogFooter>
    </DialogContent>
  )
}
