import { useEffect, useRef } from 'react'
import { init, type ECharts, type EChartsOption } from './echarts'
import { cx } from '@/lib/cx'

/**
 * Thin ECharts host. The instance is created once and updated with setOption,
 * which keeps chart updates off React's render path.
 */
export function Chart({
  option,
  className,
  onReady,
}: {
  option: EChartsOption
  className?: string
  onReady?: (chart: ECharts) => void
}) {
  const hostRef = useRef<HTMLDivElement>(null)
  const chartRef = useRef<ECharts | null>(null)
  const readyRef = useRef(onReady)
  readyRef.current = onReady

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    const chart = init(host, undefined, { renderer: 'canvas' })
    chartRef.current = chart
    readyRef.current?.(chart)
    const observer = new ResizeObserver(() => chart.resize())
    observer.observe(host)
    return () => {
      observer.disconnect()
      chart.dispose()
      chartRef.current = null
    }
  }, [])

  useEffect(() => {
    chartRef.current?.setOption(option, { notMerge: true, lazyUpdate: true })
  }, [option])

  return <div ref={hostRef} className={cx('h-full w-full', className)} />
}
