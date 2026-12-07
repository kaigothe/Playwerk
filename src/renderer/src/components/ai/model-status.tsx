import { useTranslation } from 'react-i18next'
import { Download, Square } from 'lucide-react'
import { Button } from '@renderer/components/ui/button'
import { useAiStore } from '@renderer/stores/ai-store'
import { modelText } from './model-text'

/** The download of the model: progress, stop, and start again. */
export function ModelProgress() {
  const { t } = useTranslation()
  const model = useAiStore((state) => state.model)
  const download = useAiStore((state) => state.download)
  const cancel = useAiStore((state) => state.cancel)
  if (!model) return null
  const text = modelText(model, t)
  return (
    <div className="flex flex-col gap-1.5" data-testid="ai-model" data-state={model.state}>
      <p className="text-xs" data-testid="ai-model-text">
        {text}
      </p>
      {model.state === 'downloading' && (
        <div className="flex items-center gap-2">
          <progress
            className="h-1.5 min-w-0 flex-1"
            value={model.doneBytes}
            max={Math.max(model.totalBytes, 1)}
            aria-label={text}
            data-testid="ai-progress"
          />
          <Button size="sm" variant="outline" onClick={() => void cancel()} data-testid="ai-cancel">
            <Square aria-hidden />
            {t('ai.cancel')}
          </Button>
        </div>
      )}
      {(model.state === 'absent' || model.state === 'partial' || model.state === 'failed') && (
        <div>
          <Button
            size="sm"
            variant="outline"
            onClick={() => void download()}
            data-testid="ai-download"
          >
            <Download aria-hidden />
            {t(
              model.state === 'partial'
                ? 'ai.resume'
                : model.state === 'failed'
                  ? 'ai.retry'
                  : 'ai.download',
            )}
          </Button>
        </div>
      )}
    </div>
  )
}
