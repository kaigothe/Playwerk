import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { checkBody, placeholdersOf, type SnippetScope } from '@shared/snippet'
import { Button } from '@renderer/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from '@renderer/components/ui/dialog'
import { errorMessageKey } from '@renderer/lib/ipc'
import { useProjectStore } from '@renderer/stores/project-store'
import { useSnippetStore } from '@renderer/stores/snippet-store'

const input =
  'rounded-md border bg-background px-3 text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50'

function SaveForm({ initial }: { initial: string }) {
  const { t } = useTranslation()
  const hasProject = useProjectStore((state) => !!state.project)
  const save = useSnippetStore((state) => state.save)
  const close = useSnippetStore((state) => state.closeSave)
  const error = useSnippetStore((state) => state.error)
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [body, setBody] = useState(initial)
  const [scope, setScope] = useState<SnippetScope>(hasProject ? 'team' : 'personal')
  const [busy, setBusy] = useState(false)
  const problem = checkBody(body)
  const holders = placeholdersOf(body)

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setBusy(true)
    await save({ scope, name, description, body })
    setBusy(false)
  }

  return (
    <DialogContent data-testid="snippet-save-dialog" className="max-w-xl">
      <DialogTitle className="font-display text-lg">{t('snippets.saveTitle')}</DialogTitle>
      <DialogDescription className="text-xs">{t('snippets.saveHint')}</DialogDescription>
      <form onSubmit={(event) => void submit(event)} className="flex flex-col gap-3">
        <label className="flex flex-col gap-1 text-sm">
          {t('snippets.name')}
          <input
            autoFocus
            value={name}
            onChange={(event) => setName(event.target.value)}
            className={`h-9 ${input}`}
            data-testid="snippet-name"
          />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          {t('snippets.description')}
          <input
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            className={`h-9 ${input}`}
            data-testid="snippet-description"
          />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          {t('snippets.body')}
          <textarea
            value={body}
            onChange={(event) => setBody(event.target.value)}
            rows={10}
            spellCheck={false}
            className={`py-2 font-mono text-xs ${input}`}
            data-testid="snippet-body"
          />
        </label>
        <p
          className={`text-xs ${problem ? 'text-destructive' : 'text-muted-foreground'}`}
          data-testid="snippet-body-hint"
        >
          {problem
            ? t(`snippets.problem.${problem}`)
            : holders.length > 0
              ? t('snippets.placeholders', { count: holders.length })
              : t('snippets.noPlaceholders')}
        </p>
        <fieldset className="flex flex-col gap-1 text-sm">
          <legend className="pb-1">{t('snippets.where')}</legend>
          <label className="flex items-start gap-2">
            <input
              type="radio"
              name="snippet-scope"
              checked={scope === 'team'}
              disabled={!hasProject}
              onChange={() => setScope('team')}
              data-testid="snippet-scope-team"
            />
            <span>
              {t('snippets.team')}
              <span className="block text-xs text-muted-foreground">{t('snippets.teamHint')}</span>
            </span>
          </label>
          <label className="flex items-start gap-2">
            <input
              type="radio"
              name="snippet-scope"
              checked={scope === 'personal'}
              onChange={() => setScope('personal')}
              data-testid="snippet-scope-personal"
            />
            <span>
              {t('snippets.personal')}
              <span className="block text-xs text-muted-foreground">
                {t('snippets.personalHint')}
              </span>
            </span>
          </label>
        </fieldset>
        {error && (
          <p role="alert" className="text-sm text-destructive" data-testid="snippet-error">
            {t(errorMessageKey(error))}
          </p>
        )}
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={close}>
            {t('snippets.cancel')}
          </Button>
          <Button
            type="submit"
            disabled={name.trim() === '' || problem !== undefined || busy}
            data-testid="snippet-save"
          >
            {t('snippets.save')}
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  )
}

function FillForm() {
  const { t } = useTranslation()
  const asking = useSnippetStore((state) => state.asking)
  const answer = useSnippetStore((state) => state.answer)
  const [values, setValues] = useState<Record<number, string>>({})
  if (!asking) return null
  const holders = placeholdersOf(asking.snippet.body)
  return (
    <DialogContent data-testid="snippet-fill-dialog">
      <DialogTitle className="font-display text-lg">{asking.snippet.name}</DialogTitle>
      <DialogDescription className="text-xs">
        {asking.snippet.description || t('snippets.fillHint')}
      </DialogDescription>
      <form
        onSubmit={(event) => {
          event.preventDefault()
          answer(values)
        }}
        className="flex flex-col gap-3"
      >
        {holders.map((holder, index) => (
          <label key={holder.index} className="flex flex-col gap-1 text-sm">
            {t('snippets.placeholder', { number: holder.index })}
            <input
              autoFocus={index === 0}
              value={values[holder.index] ?? holder.default}
              onChange={(event) =>
                setValues((previous) => ({ ...previous, [holder.index]: event.target.value }))
              }
              className={`h-9 ${input}`}
              data-testid={`snippet-fill-${holder.index}`}
            />
          </label>
        ))}
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={() => answer(undefined)}>
            {t('snippets.cancel')}
          </Button>
          <Button type="submit" data-testid="snippet-fill-insert">
            {t('snippets.insert')}
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  )
}

/** The two dialogs of the snippets: saving one, and filling in the placeholders of one that is inserted. */
export function SnippetDialogs() {
  const draft = useSnippetStore((state) => state.draft)
  const close = useSnippetStore((state) => state.closeSave)
  const asking = useSnippetStore((state) => state.asking)
  const answer = useSnippetStore((state) => state.answer)
  return (
    <>
      <Dialog open={draft !== undefined} onOpenChange={(open) => !open && close()}>
        {draft && <SaveForm key="save" initial={draft.body} />}
      </Dialog>
      <Dialog open={asking !== undefined} onOpenChange={(open) => !open && answer(undefined)}>
        {asking && <FillForm key={asking.snippet.id} />}
      </Dialog>
    </>
  )
}
