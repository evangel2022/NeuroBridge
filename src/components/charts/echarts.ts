/**
 * ECharts option builders for the analysis views.
 *
 * Only the modules actually used are registered, so the bundle carries the
 * line/bar charts rather than the whole library.
 */

import { use, init, type ECharts } from 'echarts/core'
import type { EChartsCoreOption as EChartsOption } from 'echarts/core'
import { LineChart, BarChart, ScatterChart } from 'echarts/charts'
import {
  GridComponent,
  TooltipComponent,
  MarkLineComponent,
  MarkAreaComponent,
  LegendComponent,
  DataZoomComponent,
} from 'echarts/components'
import { CanvasRenderer } from 'echarts/renderers'
import { BANDS } from '@/core/sim/bands'

use([
  LineChart,
  BarChart,
  ScatterChart,
  GridComponent,
  TooltipComponent,
  MarkLineComponent,
  MarkAreaComponent,
  LegendComponent,
  DataZoomComponent,
  CanvasRenderer,
])

export { init }
export type { ECharts, EChartsOption }

export const AXIS_COLOR = '#2a3747'
export const LABEL_COLOR = '#64748b'
export const INK_MUTED = '#93a2b8'

const bandAreas = BANDS.map((band) => [
  {
    xAxis: band.from,
    itemStyle: { color: band.color, opacity: 0.07 },
    label: {
      show: true,
      position: 'insideTop' as const,
      color: band.color,
      fontSize: 9,
      formatter: band.id.toUpperCase(),
      padding: [4, 0, 0, 0],
    },
  },
  { xAxis: band.to },
])

/** Power spectral density line chart with band shading. */
export function psdOption(freq: Float64Array | number[], power: Float64Array | number[], color: string): EChartsOption {
  const data: [number, number][] = []
  for (let i = 0; i < freq.length; i++) {
    if (freq[i] > 45) break
    data.push([Number(freq[i].toFixed(3)), Number(power[i].toFixed(4))])
  }
  return {
    animation: false,
    backgroundColor: 'transparent',
    grid: { left: 46, right: 14, top: 18, bottom: 34 },
    tooltip: {
      trigger: 'axis',
      backgroundColor: '#0c131f',
      borderColor: '#2a3747',
      borderWidth: 1,
      textStyle: { color: '#e8eef7', fontSize: 11 },
      axisPointer: { type: 'line', lineStyle: { color: '#2a3747' } },
      formatter: (params: unknown) => {
        const list = params as { value: [number, number] }[]
        if (!list.length) return ''
        const [f, p] = list[0].value
        return `<div style="font-family:ui-monospace,monospace;font-size:11px">${f.toFixed(2)} Hz<br/><b>${p.toFixed(2)}</b> µV²/Hz</div>`
      },
    },
    xAxis: {
      type: 'value',
      min: 0,
      max: 45,
      splitLine: { lineStyle: { color: AXIS_COLOR, opacity: 0.45 } },
      axisLine: { lineStyle: { color: AXIS_COLOR } },
      axisTick: { show: false },
      axisLabel: { color: LABEL_COLOR, fontSize: 10, formatter: '{value} Hz' },
    },
    yAxis: {
      type: 'value',
      splitLine: { lineStyle: { color: AXIS_COLOR, opacity: 0.45 } },
      axisLine: { show: false },
      axisLabel: { color: LABEL_COLOR, fontSize: 10 },
    },
    series: [
      {
        type: 'line',
        data,
        showSymbol: false,
        lineStyle: { width: 1.4, color },
        areaStyle: {
          color: {
            type: 'linear',
            x: 0,
            y: 0,
            x2: 0,
            y2: 1,
            colorStops: [
              { offset: 0, color: `${color}55` },
              { offset: 1, color: `${color}05` },
            ],
          },
        },
        markArea: { silent: true, data: bandAreas as never },
      },
    ],
  }
}

/** Five-band power bar chart. */
export function bandBarOption(values: Record<string, number>, unitLabel = 'µV²'): EChartsOption {
  return {
    animation: false,
    backgroundColor: 'transparent',
    grid: { left: 10, right: 10, top: 16, bottom: 8, containLabel: true },
    tooltip: {
      trigger: 'item',
      backgroundColor: '#0c131f',
      borderColor: '#2a3747',
      textStyle: { color: '#e8eef7', fontSize: 11 },
      formatter: (p: unknown) => {
        const item = p as { name: string; value: number }
        return `${item.name}<br/><b>${item.value.toFixed(1)}</b> ${unitLabel}`
      },
    },
    xAxis: {
      type: 'category',
      data: BANDS.map((b) => b.label),
      axisLine: { lineStyle: { color: AXIS_COLOR } },
      axisTick: { show: false },
      axisLabel: { color: INK_MUTED, fontSize: 10 },
    },
    yAxis: {
      type: 'value',
      splitLine: { lineStyle: { color: AXIS_COLOR, opacity: 0.4 } },
      axisLine: { show: false },
      axisLabel: { color: LABEL_COLOR, fontSize: 9 },
    },
    series: [
      {
        type: 'bar',
        barWidth: '46%',
        data: BANDS.map((band) => ({
          value: values[band.id] ?? 0,
          itemStyle: { color: band.color, borderRadius: [2, 2, 0, 0] },
        })),
      },
    ],
  }
}

/** Horizontal comparison of band shares across channels. */
export function channelCompareOption(
  channels: string[],
  colors: string[],
  series: { band: string; values: number[]; color: string }[],
): EChartsOption {
  return {
    animation: false,
    backgroundColor: 'transparent',
    grid: { left: 10, right: 16, top: 26, bottom: 4, containLabel: true },
    legend: {
      top: 0,
      textStyle: { color: LABEL_COLOR, fontSize: 10 },
      itemWidth: 8,
      itemHeight: 8,
    },
    tooltip: {
      trigger: 'axis',
      backgroundColor: '#0c131f',
      borderColor: '#2a3747',
      textStyle: { color: '#e8eef7', fontSize: 11 },
    },
    xAxis: {
      type: 'category',
      data: channels,
      axisLine: { lineStyle: { color: AXIS_COLOR } },
      axisTick: { show: false },
      axisLabel: { color: INK_MUTED, fontSize: 10, fontFamily: 'ui-monospace, monospace' },
    },
    yAxis: {
      type: 'value',
      splitLine: { lineStyle: { color: AXIS_COLOR, opacity: 0.4 } },
      axisLabel: { color: LABEL_COLOR, fontSize: 9, formatter: (v: number) => `${Math.round(v * 100)}%` },
    },
    series: series.map((s) => ({
      name: s.band,
      type: 'bar',
      data: s.values.map((v, i) => ({
        value: v,
        itemStyle: { color: colors[i] ? `${s.color}` : s.color },
      })),
      barMaxWidth: 16,
      itemStyle: { color: s.color, borderRadius: [2, 2, 0, 0] },
    })),
  }
}
