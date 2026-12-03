import { Component, type ErrorInfo, type ReactNode } from 'react'
import i18n from '@renderer/i18n'
import { Button } from '@renderer/components/ui/button'

interface ErrorBoundaryState {
  error?: Error
}

/**
 * Catches errors thrown while rendering anywhere below it. Without it React removes the whole
 * tree and the window turns blank. The fallback uses `i18n.t` and plain markup, not the
 * app's own components, so that it keeps working when those are what broke.
 */
export class ErrorBoundary extends Component<{ children: ReactNode }, ErrorBoundaryState> {
  override state: ErrorBoundaryState = {}

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error }
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('The interface crashed', error, info.componentStack)
  }

  override render(): ReactNode {
    const { error } = this.state
    if (!error) return this.props.children

    return (
      <div
        role="alert"
        className="flex h-full flex-col items-center justify-center gap-4 px-6 text-center"
        data-testid="crash-screen"
      >
        <h1 className="font-display text-xl">{i18n.t('crash.title')}</h1>
        <p className="max-w-md text-sm text-muted-foreground">{i18n.t('crash.description')}</p>
        <Button onClick={() => window.location.reload()}>{i18n.t('crash.reload')}</Button>
        <details className="max-w-xl text-left text-xs text-muted-foreground">
          <summary className="cursor-pointer">{i18n.t('crash.details')}</summary>
          <pre className="mt-2 break-words whitespace-pre-wrap">{error.message}</pre>
        </details>
      </div>
    )
  }
}
