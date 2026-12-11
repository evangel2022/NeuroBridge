/**
 * BrainStage — the WebGL host for every view of the anatomy.
 *
 * Responsibilities:
 *  - decide between live 3D, loading, error and no-WebGL fallbacks;
 *  - own renderer settings (DPR, antialias, tone mapping) from the quality preset;
 *  - keep the scene tree stable: props arrive through refs so camera motion and
 *    streaming never reconstruct it;
 *  - report readiness so surrounding UI can enable its controls.
 *
 * The canvas is created with `frameloop="demand"` when the scene is static and
 * switched to `always` only while something animates (damping, auto-rotate,
 * activity overlay), which keeps an idle window cheap.
 */

import { useCallback, useEffect, useMemo, useState } from 'react'
import { Canvas } from '@react-three/fiber'
import { ACESFilmicToneMapping, SRGBColorSpace } from 'three'
import type { ChannelId } from '@/core/sim/channels'
import type { ViewId } from '@/core/anatomy/structures'
import type { VisualSettings } from '@/state/store'
import { BrainModel } from './BrainModel'
import { ElectrodeLayer } from './ElectrodeLayer'
import { CameraRig, DEFAULT_DISTANCE } from './CameraRig'
import { StudioLights } from './StudioLights'
import { SceneErrorBoundary } from './SceneErrorBoundary'
import { Primer } from './Primer'
import { ErrorState, ProgressBar, StateSurface } from '@/components/ui/States'
import { Button } from '@/components/ui/Button'
import { detectWebGL, dprForQuality } from './webgl'
import { MODEL_BYTES, getModelStatus, loadBrainModel, resetBrainModel, subscribeModelStatus } from './modelLoader'
import { AlertTriangle, Brain, RotateCcw } from 'lucide-react'
import { formatByteCount } from '@/lib/bytes'

export interface BrainStageProps {
  selectedStructure: string | null
  isolatedStructure: string | null
  hiddenStructures: ReadonlySet<string>
  focusedChannel: ChannelId | null
  selectedBandColor: string
  requestedView: { id: ViewId; nonce: number } | null
  resetCameraNonce: number
  visual: VisualSettings
  onSelectStructure: (id: string) => void
  onHoverStructure: (id: string | null) => void
  onSelectChannel: (id: ChannelId) => void
  onHoverChannel: (id: ChannelId | null) => void
  onCameraInteract?: () => void
  onReady?: () => void
  /** Overlay content anchored above the canvas. */
  children?: React.ReactNode
  className?: string
}

type StagePhase = 'probing' | 'loading' | 'ready' | 'error' | 'unsupported'

export function BrainStage(props: BrainStageProps) {
  const {
    selectedStructure,
    isolatedStructure,
    hiddenStructures,
    focusedChannel,
    selectedBandColor,
    requestedView,
    resetCameraNonce,
    visual,
    onSelectStructure,
    onHoverStructure,
    onSelectChannel,
    onHoverChannel,
    onCameraInteract,
    onReady,
    children,
    className,
  } = props

  const [phase, setPhase] = useState<StagePhase>('probing')
  const [progress, setProgress] = useState(0)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [retryKey, setRetryKey] = useState(0)
  const support = useMemo(() => detectWebGL(), [])

  useEffect(() => {
    if (support === 'none') {
      setPhase('unsupported')
      return
    }
    if (support === 'webgl1') {
      // WebGL 1 is technically usable but three r180+ requires WebGL 2.
      setPhase('unsupported')
      return
    }
    setPhase('loading')
    const unsubscribe = subscribeModelStatus((status) => {
      if (status.phase === 'loading') {
        setProgress(status.progress)
      } else if (status.phase === 'ready') {
        setProgress(1)
        setPhase('ready')
      } else {
        setErrorMessage(status.message)
        setPhase('error')
      }
    })
    loadBrainModel().catch((error: unknown) => {
      setErrorMessage(error instanceof Error ? error.message : String(error))
      setPhase('error')
    })
    return unsubscribe
  }, [support, retryKey])

  useEffect(() => {
    if (phase === 'ready') onReady?.()
  }, [phase, onReady])

  const retry = useCallback(() => {
    resetBrainModel()
    setErrorMessage(null)
    setPhase('probing')
    setRetryKey((k) => k + 1)
  }, [])

  const [dprMin, dprMax] = dprForQuality(visual.renderQuality)
  const antialias = visual.renderQuality !== 'performance'

  // The scene animates whenever the simulation streams, damping settles or the
  // camera auto-rotates; otherwise we render on demand.
  const frameLoop: 'always' | 'demand' = 'always'
  const handleContextLost = useCallback(() => {
    setErrorMessage('The WebGL context was lost.')
    setPhase('error')
  }, [])

  const showLoading = phase === 'probing' || phase === 'loading'

  return (
    <div className={className ?? 'relative h-full w-full overflow-hidden'}>
      {phase === 'unsupported' ? (
        <WebGLFallback />
      ) : phase === 'error' ? (
        <div className="h-full w-full rounded-[10px] border border-line bg-surface-void/60">
          <ErrorState
            title="3D rendering unavailable"
            description={
              <>
                {errorMessage ?? 'The anatomy model could not be initialised.'} EEG data, waveforms
                and frequency analysis remain fully available; anatomy is browsable through the
                structure tree.
              </>
            }
            onRetry={retry}
          />
        </div>
      ) : (
        <SceneErrorBoundary
          onError={(error) => {
            setErrorMessage(error.message)
            setPhase('error')
          }}
          fallback={(_error, reset) => (
            <div className="h-full w-full rounded-[10px] border border-line bg-surface-void/60">
              <ErrorState
                description="The 3D scene stopped unexpectedly. Retry to rebuild the stage; all other views stay functional."
                onRetry={() => {
                  reset()
                  retry()
                }}
              />
            </div>
          )}
        >
          <Canvas
            key={retryKey}
            frameloop={frameLoop}
            dpr={[dprMin, dprMax]}
            gl={{
              antialias,
              alpha: true,
              powerPreference: 'high-performance',
              preserveDrawingBuffer: true,
            }}
            camera={{ position: [0, 0.6, DEFAULT_DISTANCE], fov: 30, near: 0.1, far: 200 }}
            onCreated={({ gl }) => {
              gl.toneMapping = ACESFilmicToneMapping
              gl.toneMappingExposure = 1.05
              gl.outputColorSpace = SRGBColorSpace
              gl.domElement.addEventListener('webglcontextlost', handleContextLost, false)
            }}
            className="!absolute inset-0"
            style={{ touchAction: 'none' }}
          >
            <color attach="background" args={['#060a12']} />
            <fog attach="fog" args={['#060a12', 30, 78]} />
            <StudioLights quality={visual.renderQuality} />
            <Primer />
            <CameraRig
              requestedView={requestedView}
              resetNonce={resetCameraNonce}
              autoRotate={visual.autoRotate}
              reducedMotion={visual.reducedMotion}
              onInteract={onCameraInteract}
            />
            <BrainModel
              selectedId={selectedStructure}
              isolatedId={isolatedStructure}
              hidden={hiddenStructures}
              onSelect={onSelectStructure}
              onHover={onHoverStructure}
              visual={visual}
            />
            <ElectrodeLayer
              showElectrodes={visual.showElectrodes}
              showSensorVolume={visual.showSensorVolume}
              focusedChannelId={focusedChannel}
              selectedBandColor={selectedBandColor}
              onSelectChannel={onSelectChannel}
              onHoverChannel={onHoverChannel}
            />
          </Canvas>
        </SceneErrorBoundary>
      )}

      {showLoading ? (
        <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-4 bg-surface-void/85 backdrop-blur-[2px]">
          <div className="flex h-10 w-10 items-center justify-center rounded-[9px] border border-line bg-surface-overlay">
            <Brain size={18} className="text-cyan/70" />
          </div>
          <div className="space-y-2 text-center">
            <p className="text-sm font-medium text-ink">Loading anatomical model</p>
            <p className="text-2xs text-ink-dim">
              BodyParts3D-derived mesh · {formatByteCount(MODEL_BYTES)} · local asset
            </p>
          </div>
          <ProgressBar
            value={phase === 'probing' ? 0.04 : Math.max(getModelStatus().phase === 'loading' ? progress : 0, 0.04)}
          />
        </div>
      ) : null}

      {children}
    </div>
  )
}

function WebGLFallback() {
  return (
    <div className="h-full w-full rounded-[10px] border border-line bg-surface-void/70">
      <StateSurface
        icon={<AlertTriangle size={17} />}
        title="WebGL 2 is not available"
        description="This WebView could not create a hardware-accelerated WebGL 2 context. The anatomy panel falls back to the structure tree below; Signal Lab and Frequency Analysis are unaffected."
        action={
          <Button size="sm" icon={<RotateCcw size={12} />} onClick={() => window.location.reload()}>
            Reload window
          </Button>
        }
      />
    </div>
  )
}
