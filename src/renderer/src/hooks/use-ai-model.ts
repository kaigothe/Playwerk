import { useEffect } from 'react'
import { useAiStore } from '@renderer/stores/ai-store'

/** Follows the model on disk and its download (the settings and the module explorer show it). */
export function useAiModel(): void {
  useEffect(() => {
    return window.playwerk.ai.model(undefined, {
      onData: (model) => useAiStore.getState().setModel(model),
      onError: (error) => console.error('The AI model stream stopped', error),
    })
  }, [])
}
