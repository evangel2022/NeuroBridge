import { useCallback, useEffect, useState } from 'react'
import { TopBar, BandSwitcher } from '@/components/layout/TopBar'
import { AppNav, ROUTE_TITLES } from '@/components/layout/Nav'
import { AppErrorBoundary } from '@/components/layout/AppErrorBoundary'
import { StatusChip } from '@/components/ui/Status'
import { DashboardPage } from '@/pages/DashboardPage'
import { BrainTwinPage } from '@/pages/BrainTwinPage'
import { SignalLabPage } from '@/pages/SignalLabPage'
import { FrequencyPage } from '@/pages/FrequencyPage'
import { ElectrodesPage } from '@/pages/ElectrodesPage'
import { ExperimentsPage } from '@/pages/ExperimentsPage'
import { SettingsPage } from '@/pages/SettingsPage'
import { store, useUiState, type RouteId } from '@/state/store'
import { useSyncExternalStore } from 'react'
import { replayController } from '@/core/eeg/replayController'
import { BANDS } from '@/core/sim/bands'

const ROUTE_ORDER: RouteId[] = [
  'dashboard',
  'braintwin',
  'signal-lab',
  'frequency',
  'electrodes',
  'experiments',
  'settings',
]

const ROUTE_HINT: Record<RouteId, string> = {
  dashboard: 'System overview and live activity',
  braintwin: 'Anatomical 3D brain · simulated sensor overlay',
  'signal-lab': 'Eight-channel simulated waveforms',
  frequency: 'Spectrum and five-band power',
  electrodes: 'Montage, channel status and impedance',
  experiments: 'Experiment planner (UI shell)',
  settings: 'Visual, rendering and simulation controls',
}

function PageFor({ route, stageMounted }: { route: RouteId; stageMounted: boolean }) {
  switch (route) {
    case 'dashboard':
      return <DashboardPage />
    case 'braintwin':
      // `stageMounted` is false for exactly one commit while leaving this route,
      // which lets BrainTwinPage unmount its WebGL canvas on its own terms.
      return <BrainTwinPage stageMounted={stageMounted} />
    case 'signal-lab':
      return <SignalLabPage />
    case 'frequency':
      return <FrequencyPage />
    case 'electrodes':
      return <ElectrodesPage />
    case 'experiments':
      return <ExperimentsPage />
    case 'settings':
      return <SettingsPage />
  }
}

let autostarted = false

export function App() {
  const ui = useUiState()
  const [force] = useState(0)
  const [pendingRoute, setPendingRoute] = useState<RouteId | null>(null)

  // Start the simulated stream on first launch so the owner immediately sees a
  // live workstation. Guarded so StrictMode's double-effect cannot double-start.
  useEffect(() => {
    if (autostarted) return
    autostarted = true
    store.engine.start()
  }, [])

  /**
   * Route changes that leave BrainTwin Studio happen in two steps.
   *
   * react-three-fiber releases its renderer inside a `useInsertionEffect`
   * cleanup. If that happens while React is still rendering the outgoing tree,
   * React 19 reports a "synchronously unmount a root during render" race. By
   * asking BrainTwin Studio to unmount its Canvas first and committing that
   * (an ordinary render), the R3F cleanup runs in its own commit and the race
   * never occurs. Route changes that stay within BrainTwin are immediate.
   */
  const navigate = useCallback(
    (route: RouteId) => {
      const current = store.getState().route
      if (current === route) return
      if (current === 'braintwin') {
        setPendingRoute(route)
        return
      }
      store.navigate(route)
    },
    [],
  )

  useEffect(() => {
    if (!pendingRoute) return
    // Let the canvas-unmounting commit land before switching routes.
    const id = requestAnimationFrame(() => {
      store.navigate(pendingRoute)
      setPendingRoute(null)
    })
    return () => cancelAnimationFrame(id)
  }, [pendingRoute])
  const deferNavigate = navigate

  // Keyboard navigation between routes (Alt+1…7) and transport (Space is
  // reserved for focused controls, so play/pause uses Alt+P).
  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null
      const typing =
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
      if (typing) return

      if (event.altKey && event.code.startsWith('Digit')) {
        const index = Number(event.code.replace('Digit', '')) - 1
        if (index >= 0 && index < ROUTE_ORDER.length) {
          event.preventDefault()
          deferNavigate(ROUTE_ORDER[index])
        }
        return
      }
      if (event.altKey && event.code === 'KeyP') {
        event.preventDefault()
        if (store.engine.getState() === 'running') store.engine.pause()
        else store.engine.start()
        return
      }
      if (event.key === 'Escape') {
        if (store.getState().isolatedStructure) store.clearIsolation()
        else if (store.getState().selectedStructure) store.selectStructure(null)
      }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [force, navigate])

  const band = BANDS.find((b) => b.id === ui.selectedBand)!
  // The footer must state which kind of data is on screen: the app can run the
  // synthetic generator (NB-UI-001) or replay a real recorded session (NB-002-D).
  const replayStatus = useSyncExternalStore(
    replayController.subscribe,
    replayController.getStatus,
    replayController.getStatus,
  )
  const sourceKind = replayStatus.metadata ? replayStatus.metadata.provenance.kind : 'synthetic'
  const SOURCE_LABEL: Record<string, string> = {
    recorded: `Recorded EEG replay · ${replayStatus.recordingId ?? ''} · not clinically valid`,
    replay: `Recorded EEG replay · ${replayStatus.recordingId ?? ''} · not clinically valid`,
    device: 'Live device stream · not clinically valid',
    synthetic: 'Synthetic data — not clinically valid',
  }

  return (
    <AppErrorBoundary onError={(error) => store.reportError(error.message)}>
      <div className="flex h-full min-h-0 flex-col overflow-hidden bg-surface-base">
        <TopBar>
          <BandSwitcher />
        </TopBar>

        <div className="flex h-11 shrink-0 items-center gap-4 border-b border-line bg-surface-raised/60 px-4">
          <AppNav active={ui.route} onSelect={navigate} />
          <div className="ml-auto flex min-w-0 items-center gap-2.5">
            <span className="hidden min-w-0 truncate text-2xs text-ink-faint 2xl:block">{ROUTE_HINT[ui.route]}</span>
            <StatusChip tone="idle" className="shrink-0">
              <span className="font-mono">{band.symbol}</span> {band.label} {band.from}–{band.to} Hz
            </StatusChip>
          </div>
        </div>

        <main className="min-h-0 flex-1 overflow-hidden p-3">
          <div key={ui.route} className="h-full min-h-0">
            <PageFor route={ui.route} stageMounted={pendingRoute === null} />
          </div>
        </main>

        <footer className="flex h-6 shrink-0 items-center justify-between border-t border-line bg-surface-base px-4 text-[10px] text-ink-faint">
          <span className="flex items-center gap-2">
            <span className="font-medium text-ink-dim">{ROUTE_TITLES[ui.route]}</span>
            <span aria-hidden="true">·</span>
            <span>{SOURCE_LABEL[sourceKind]}</span>
          </span>
          <span className="hidden items-center gap-3 md:flex">
            <span>
              <span className="kbd">Alt</span> + <span className="kbd">1–7</span> navigate
            </span>
            <span>
              <span className="kbd">Alt</span> + <span className="kbd">P</span> play/pause
            </span>
            <span>
              <span className="kbd">Esc</span> clear selection
            </span>
          </span>
        </footer>
      </div>
    </AppErrorBoundary>
  )
}
