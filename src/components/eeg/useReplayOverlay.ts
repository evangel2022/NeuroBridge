import { useEffect, useRef } from 'react'
import { attachReplaySource, detachReplaySource } from '@/components/brain/liveOverlay'
import { replayToOverlay } from '@/core/eeg/frameAdapter'
import { replayController } from '@/core/eeg/replayController'
import type { EegReplayFrame } from '@/core/eeg/bridge'
import { BAND_BY_ID } from '@/core/sim/bands'
import type { BandId } from '@/core/sim/bands'
import { store, useUiState } from '@/state/store'

/**
 * Bridges the replay controller into the 3D scene's overlay registry.
 *
 * Mounted once by BrainTwinPage. While a recording is playing it owns the
 * overlay; when playback stops or the page unmounts it hands control back to the
 * synthetic engine so NB-UI-001 behaviour is exactly preserved.
 *
 * The selected band is read from a ref rather than a dependency so changing the
 * band does not tear down and rebuild the subscription (which would drop frames).
 */
export function useReplayOverlay(): void {
  const ui = useUiState()
  const bandRef = useRef<BandId>(ui.selectedBand)
  bandRef.current = ui.selectedBand

  useEffect(() => {
    const subscribe = (handler: (frame: unknown) => void) =>
      replayController.onFrame((frame) => handler(frame))

    const mapper = (frame: unknown) => {
      const typed = frame as EegReplayFrame
      const band = bandRef.current
      const overlay = replayToOverlay(typed, band)
      return { ...overlay, color: BAND_BY_ID[band].color }
    }

    attachReplaySource(subscribe, mapper)

    const off = replayController.subscribe(() => {
      const state = replayController.getStatus().state
      if (state === 'idle' || state === 'error') {
        detachReplaySource()
      } else {
        // Re-attach idempotently: a reload while mounted must keep replay owned.
        attachReplaySource(subscribe, mapper)
      }
    })

    return () => {
      off()
      detachReplaySource()
    }
  }, [])

  // Selecting a different band re-tints the current frame immediately rather
  // than waiting for the next playback tick.
  useEffect(() => {
    const frame = replayController.getCurrentFrame()
    if (!frame) return
    store.setBand(ui.selectedBand)
  }, [ui.selectedBand])
}
