import { GraduationCap, X } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@renderer/components/ui/button'
import { DocMarkdown } from '@renderer/components/modules/doc-markdown'
import { errorMessageKey, IpcCallError, unwrap } from '@renderer/lib/ipc'
import { useEditorStore } from '@renderer/stores/editor-store'
import { useNavigationStore } from '@renderer/stores/navigation-store'
import { useProjectStore } from '@renderer/stores/project-store'
import { useSettingsStore } from '@renderer/stores/settings-store'
import { TERM_IDS, TOUR_IDS, termText, tourSteps, type TourId } from './content'
import { useLearnStore } from './learn-store'
import { TOUR_TARGETS } from './tours'

/** The learning mode's help: a button at the corner that opens the tours and the glossary. */
export function LearnDock() {
  const { t } = useTranslation()
  const settings = useSettingsStore((state) => state.settings)
  const open = useLearnStore((state) => state.open)
  const setOpen = useLearnStore((state) => state.setOpen)
  if (settings?.learnMode !== true) return null
  return (
    <div className="fixed right-4 bottom-10 z-40 flex flex-col items-end gap-2">
      {open && <LearnPanel language={settings.language} />}
      <Button
        type="button"
        size="sm"
        data-testid="learn-toggle"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <GraduationCap className="size-4" aria-hidden />
        {t('learn.button')}
      </Button>
    </div>
  )
}

function LearnPanel({ language }: { language: 'de' | 'en' }) {
  const { t } = useTranslation()
  const tour = useLearnStore((state) => state.tour)
  const setOpen = useLearnStore((state) => state.setOpen)
  return (
    <section
      aria-label={t('learn.title')}
      data-testid="learn-panel"
      className="flex max-h-[70vh] w-96 flex-col gap-3 overflow-y-auto rounded-lg border bg-popover p-4 text-popover-foreground shadow-lg"
    >
      <header className="flex items-center justify-between">
        <h2 className="font-display text-base">{t('learn.title')}</h2>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-label={t('learn.close')}
          onClick={() => setOpen(false)}
        >
          <X className="size-4" aria-hidden />
        </Button>
      </header>
      {tour ? <TourRunner tour={tour} language={language} /> : <Overview language={language} />}
    </section>
  )
}

function Overview({ language }: { language: 'de' | 'en' }) {
  const { t } = useTranslation()
  const start = useLearnStore((state) => state.start)
  return (
    <>
      <p className="text-sm text-muted-foreground">{t('learn.intro')}</p>
      <h3 className="text-sm font-medium">{t('learn.tours')}</h3>
      <ul className="flex flex-col gap-2">
        {TOUR_IDS.map((id) => (
          <li key={id}>
            <button
              type="button"
              data-testid={`tour-${id}`}
              onClick={() => start(id)}
              className="w-full rounded-md border p-2 text-left text-sm hover:bg-accent"
            >
              <span className="block font-medium">{t(`learn.tour.${id}.title`)}</span>
              <span className="block text-xs text-muted-foreground">
                {t(`learn.tour.${id}.about`)}
              </span>
              <span className="block text-xs text-muted-foreground">
                {t('learn.steps', { count: tourSteps(language, id).length })}
              </span>
            </button>
          </li>
        ))}
      </ul>
      <h3 className="text-sm font-medium">{t('learn.terms')}</h3>
      <ul className="flex flex-col gap-2" data-testid="learn-glossary">
        {TERM_IDS.map((id) => (
          <li key={id}>
            <DocMarkdown markdown={termText(language, id)} className="text-xs" />
          </li>
        ))}
      </ul>
    </>
  )
}

function TourRunner({ tour, language }: { tour: TourId; language: 'de' | 'en' }) {
  const { t } = useTranslation()
  const step = useLearnStore((state) => state.step)
  const go = useLearnStore((state) => state.go)
  const leave = useLearnStore((state) => state.leave)
  const setSection = useNavigationStore((state) => state.setSection)
  const openFile = useEditorStore((state) => state.openFile)
  const openPath = useProjectStore((state) => state.openPath)
  const [error, setError] = useState<string | undefined>()
  const [busy, setBusy] = useState(false)

  const steps = tourSteps(language, tour)
  const current = steps[step]
  const target = TOUR_TARGETS[tour][step]
  if (!current) return null
  const last = step === steps.length - 1

  const show = async () => {
    setError(undefined)
    if (target?.section) setSection(target.section)
    if (target?.file) await openFile(target.file).catch(() => undefined)
  }
  const openExample = async () => {
    setBusy(true)
    setError(undefined)
    try {
      const path = await unwrap(window.playwerk.learn.createExample())
      await openPath(path)
      setSection('project')
    } catch (failure) {
      setError(t(errorMessageKey(failure instanceof IpcCallError ? failure.code : 'internal')))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div
      className="flex flex-col gap-3"
      data-testid="tour-runner"
      data-tour={tour}
      data-step={step}
    >
      <p className="text-xs text-muted-foreground">
        {t(`learn.tour.${tour}.title`)} ·{' '}
        {t('learn.stepOf', { step: step + 1, count: steps.length })}
      </p>
      <h3 className="font-display text-base" data-testid="tour-step-title">
        {current.title}
      </h3>
      <DocMarkdown markdown={current.markdown} />
      {target?.action === 'openExample' && (
        <Button
          type="button"
          data-testid="tour-open-example"
          disabled={busy}
          onClick={() => void openExample()}
        >
          {t('learn.openExample')}
        </Button>
      )}
      {(target?.section || target?.file) && target.action === undefined && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="self-start"
          data-testid="tour-show"
          onClick={() => void show()}
        >
          {t('learn.show')}
        </Button>
      )}
      {error && (
        <p className="text-sm text-destructive" role="alert">
          {error}
        </p>
      )}
      <div className="flex items-center justify-between">
        <Button type="button" variant="ghost" size="sm" data-testid="tour-leave" onClick={leave}>
          {t('learn.leave')}
        </Button>
        <div className="flex gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={step === 0}
            onClick={() => go(step - 1)}
          >
            {t('learn.back')}
          </Button>
          <Button
            type="button"
            size="sm"
            data-testid="tour-next"
            onClick={() => (last ? leave() : go(step + 1))}
          >
            {last ? t('learn.finish') : t('learn.next')}
          </Button>
        </div>
      </div>
    </div>
  )
}
