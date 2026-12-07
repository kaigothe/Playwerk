import type { TFunction } from 'i18next'
import type { AiModelStatus } from '@shared/ai'

const mb = (bytes: number) => Math.round(bytes / 1_048_576)

/** What the model is doing, as text: for the explorer's banner and the settings. */
export function modelText(model: AiModelStatus, t: TFunction): string {
  switch (model.state) {
    case 'ready':
      return t('ai.ready')
    case 'downloading':
      return t('ai.downloading', {
        done: mb(model.doneBytes),
        total: mb(model.totalBytes),
        percent: model.totalBytes > 0 ? Math.floor((model.doneBytes / model.totalBytes) * 100) : 0,
      })
    case 'partial':
      return t('ai.partial', { done: mb(model.doneBytes), total: mb(model.totalBytes) })
    case 'failed':
      return t('ai.failed', { reason: t(`ai.error.${model.error ?? 'network'}`) })
    case 'absent':
      return t('ai.absent', { total: mb(model.totalBytes) })
  }
}
