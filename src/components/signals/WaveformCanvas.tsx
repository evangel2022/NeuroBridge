/**
 * Eight-channel EEG waveform canvas.
 *
 * Rendering contract:
 *  - One pre-allocated Float32Array scratch per channel, reused every frame;
 *  - reads directly from the engine's persistent ring buffers (no React state);
 *  - draws on a dedicated animation loop at display refresh rate;
 *  - supports an optional focus channel rendered at larger gain, channel
 *    enable/disable, time-window and amplitude controls.
 *
 * The stacked layout keeps one lane per enabled channel with a shared time axis.
 */

import { useEffect, useRef } from 'react'
import { CHANNELS, type ChannelId } from '@/core/sim/channels'
import { store } from '@/state/store'
import type { TransportState } from '@/core/data/types'

export interface WaveformCanvasProps {
  timeWindow: number
  amplitudeScale: number
  focusedChannel: ChannelId | null
  /** Draw a labelled grid, lane separators and the focus highlight. */
  showGrid?: boolean
  /** Compact mode hides axis labels (used by the dashboard preview). */
  compact?: boolean
  onDraw?: (info: { state: TransportState; lanes: number }) => void
}

const LANE_GAP = 6
const LEFT_GUTTER = 34
const COLORS = {
  background: '#070b14',
  gridMinor: 'rgba(29, 40, 56, 0.55)',
  gridMajor: 'rgba(42, 55, 71, 0.85)',
  axis: '#64748b',
  label: '#93a2b8',
  labelDim: '#475569',
  zero: 'rgba(58, 74, 96, 0.9)',
  focusBand: 'rgba(34, 211, 238, 0.06)',
}

export function WaveformCanvas({
  timeWindow,
  amplitudeScale,
  focusedChannel,
  showGrid = true,
  compact = false,
  onDraw,
}: WaveformCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const containerRef = useRef<HTMLDivElement>(null)
  const scratch = useRef<Record<string, Float32Array>>({})
  const config = useRef({ timeWindow, amplitudeScale, focusedChannel, showGrid, compact })
  config.current = { timeWindow, amplitudeScale, focusedChannel, showGrid, compact }
  const drawInfo = useRef(onDraw)
  drawInfo.current = onDraw

  useEffect(() => {
    const canvas = canvasRef.current
    const container = containerRef.current
    if (!canvas || !container) return
    const ctx = canvas.getContext('2d', { alpha: false })
    if (!ctx) return

    let raf = 0
    let width = 0
    let height = 0
    let dpr = 1

    const resize = () => {
      const rect = container.getBoundingClientRect()
      dpr = Math.min(window.devicePixelRatio || 1, 2)
      width = Math.max(1, Math.floor(rect.width))
      height = Math.max(1, Math.floor(rect.height))
      canvas.width = Math.floor(width * dpr)
      canvas.height = Math.floor(height * dpr)
      canvas.style.width = `${width}px`
      canvas.style.height = `${height}px`
    }

    const observer = new ResizeObserver(resize)
    observer.observe(container)
    resize()

    const draw = () => {
      raf = requestAnimationFrame(draw)
      const engine = store.engine
      const { timeWindow: tw, amplitudeScale: amp, focusedChannel: focus, showGrid: grid, compact: mini } = config.current
      const sr = engine.getSampleRate()
      const history = engine.history
      const sampleCount = Math.max(2, Math.round(tw * sr))

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.fillStyle = COLORS.background
      ctx.fillRect(0, 0, width, height)

      const enabled = CHANNELS.filter((c) => engine.isChannelEnabled(c.id))
      if (enabled.length === 0) {
        ctx.fillStyle = COLORS.labelDim
        ctx.font = '12px ui-sans-serif, system-ui'
        ctx.textAlign = 'center'
        ctx.fillText('All channels disabled — enable a channel to stream data', width / 2, height / 2)
        return
      }

      const gutter = mini ? 0 : LEFT_GUTTER
      const plotLeft = gutter
      const plotWidth = Math.max(10, width - gutter - 6)
      const laneHeight = (height - LANE_GAP * (enabled.length - 1)) / enabled.length
      const available = Math.max(0, Math.min(sampleCount, history.length))
      const startAbs = history.channels.Fp1.head - available
      const pxPerSecond = plotWidth / tw

      // Pre-allocate per-channel scratch buffers exactly once per window size.
      for (const channel of CHANNELS) {
        const existing = scratch.current[channel.id]
        if (!existing || existing.length !== sampleCount) {
          scratch.current[channel.id] = new Float32Array(sampleCount)
        }
      }

      if (grid) {
        // Vertical time grid, one second and quarter-second intervals.
        ctx.lineWidth = 1
        for (let t = 0; t <= tw + 0.0001; t += 0.25) {
          const x = Math.round(plotLeft + t * pxPerSecond) + 0.5
          ctx.strokeStyle = t % 1 === 0 ? COLORS.gridMajor : COLORS.gridMinor
          ctx.beginPath()
          ctx.moveTo(x, 0)
          ctx.lineTo(x, height)
          ctx.stroke()
        }
      }

      enabled.forEach((channel, lane) => {
        const top = lane * (laneHeight + LANE_GAP)
        const centre = top + laneHeight / 2
        const isFocus = channel.id === focus && enabled.length > 1
        const laneGain = (laneHeight / 2 - 4) / 55
        const gain = laneGain * amp * (isFocus ? 1.35 : 1)

        if (grid) {
          if (isFocus) {
            ctx.fillStyle = COLORS.focusBand
            ctx.fillRect(plotLeft, top, plotWidth, laneHeight)
          }
          ctx.strokeStyle = COLORS.zero
          ctx.beginPath()
          ctx.moveTo(plotLeft, Math.round(centre) + 0.5)
          ctx.lineTo(plotLeft + plotWidth, Math.round(centre) + 0.5)
          ctx.stroke()
        }

        const buffer = scratch.current[channel.id]
        // Copy the visible window from the persistent ring buffer.
        history.channels[channel.id].copyWindow(startAbs, sampleCount, buffer)

        ctx.beginPath()
        if (available > 1) {
          // Map sample index → x. Only the visible `available` samples are drawn;
          // the rest of the window is empty (stream not yet long enough).
          const first = sampleCount - available
          const step = plotWidth / Math.max(1, sampleCount - 1)
          for (let i = 0; i < available; i++) {
            const value = buffer[i]
            const x = plotLeft + (first + i) * step
            const y = centre - value * gain
            if (i === 0) ctx.moveTo(x, y)
            else ctx.lineTo(x, y)
          }
        }
        ctx.lineWidth = isFocus ? 1.6 : 1.15
        ctx.strokeStyle = channel.color
        ctx.globalAlpha = isFocus ? 1 : 0.9
        ctx.lineJoin = 'round'
        ctx.lineCap = 'round'
        ctx.stroke()
        ctx.globalAlpha = 1

        if (!mini) {
          ctx.fillStyle = isFocus ? '#e8eef7' : COLORS.label
          ctx.font = `${isFocus ? '600 ' : ''}11px ui-monospace, "Cascadia Mono", Consolas, monospace`
          ctx.textAlign = 'left'
          ctx.textBaseline = 'middle'
          ctx.fillText(channel.id, 6, centre + 0.5)
          if (isFocus) {
            ctx.fillStyle = channel.color
            ctx.fillRect(0, top + 2, 2, laneHeight - 4)
          }
        }
      })

      // Time axis labels at the bottom edge.
      if (grid && !mini) {
        ctx.fillStyle = COLORS.labelDim
        ctx.font = '10px ui-monospace, Consolas, monospace'
        ctx.textAlign = 'center'
        ctx.textBaseline = 'bottom'
        const tickStep = tw > 6 ? 2 : 1
        for (let t = tickStep; t < tw; t += tickStep) {
          ctx.fillText(`−${tw - t}s`, plotLeft + t * pxPerSecond, height - 2)
        }
      }

      drawInfo.current?.({ state: engine.getState(), lanes: enabled.length })
    }

    raf = requestAnimationFrame(draw)
    return () => {
      cancelAnimationFrame(raf)
      observer.disconnect()
    }
  }, [])

  return (
    <div ref={containerRef} className="relative h-full w-full overflow-hidden">
      <canvas ref={canvasRef} className="block h-full w-full" aria-hidden="true" />
      <span className="sr-only">
        Eight-channel simulated EEG waveform. Use the Signal Lab channel list for per-channel signal
        values. This is synthetic data.
      </span>
    </div>
  )
}
