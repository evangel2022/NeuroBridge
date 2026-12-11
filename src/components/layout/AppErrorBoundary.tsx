import { Component, type ErrorInfo, type ReactNode } from 'react'
import { AlertTriangle, RotateCcw } from 'lucide-react'
import { Button } from '@/components/ui/Button'

interface Props {
  children: ReactNode
  /** Called so the shell can surface the failure to the store. */
  onError?: (error: Error) => void
}

interface State {
  error: Error | null
}

/** Top-level boundary: a route failure must never take down the whole window. */
export class AppErrorBoundary extends Component<Props, State> {
  override state: State = { error: null }

  static getDerivedStateFromError(error: Error): State {
    return { error }
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('[NeuroBridge] UI error:', error, info.componentStack)
    this.props.onError?.(error)
  }

  override render(): ReactNode {
    if (!this.state.error) return this.props.children
    return (
      <div className="flex h-full w-full items-center justify-center p-8">
        <div className="max-w-md space-y-3 rounded-[10px] border border-err/30 bg-surface-raised p-6 text-center">
          <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-[8px] border border-err/35 bg-err/10 text-err">
            <AlertTriangle size={18} />
          </div>
          <h1 className="text-sm font-semibold text-ink">This view stopped unexpectedly</h1>
          <p className="text-xs leading-5 text-ink-dim">
            {this.state.error.message || 'An unknown rendering error occurred.'}
          </p>
          <div className="flex justify-center gap-2 pt-1">
            <Button size="sm" variant="primary" onClick={() => this.setState({ error: null })}>
              Retry view
            </Button>
            <Button
              size="sm"
              variant="secondary"
              icon={<RotateCcw size={12} />}
              onClick={() => window.location.reload()}
            >
              Reload application
            </Button>
          </div>
        </div>
      </div>
    )
  }
}
