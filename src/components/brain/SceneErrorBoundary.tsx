import { Component, type ErrorInfo, type ReactNode } from 'react'

interface Props {
  fallback: (error: Error, reset: () => void) => ReactNode
  onError?: (error: Error) => void
  children: ReactNode
}

interface State {
  error: Error | null
}

/**
 * Catches render-time failures inside the WebGL subtree (shader compile errors,
 * missing assets, context loss) so a broken 3D stage can never blank the app.
 */
export class SceneErrorBoundary extends Component<Props, State> {
  override state: State = { error: null }

  static getDerivedStateFromError(error: Error): State {
    return { error }
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    // Surface to the console for the owner's inspection, then let the fallback run.
    console.error('[NeuroBridge] 3D scene error:', error.message, info.componentStack)
    this.props.onError?.(error)
  }

  private reset = (): void => {
    this.setState({ error: null })
  }

  override render(): ReactNode {
    if (this.state.error) return this.props.fallback(this.state.error, this.reset)
    return this.props.children
  }
}
