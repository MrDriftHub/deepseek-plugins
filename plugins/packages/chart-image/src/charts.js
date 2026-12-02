/**
 * ECharts option construction for every supported chart type.
 *
 * One figure becomes one option: panels append their own grids, axes and series
 * with remapped indices, so a 2x2 figure is a single deterministic render pass
 * with one shared palette and one outer frame.
 */

import {
  DEFAULT_FONT, OTHER_COLOR, themeTokens, marginsFor, fmtNumber,
  percentShares, mixColor,
} from './format.js'
import {
  readCartesian, readGauge, readGroups, readItems, readLinks, readMatrix,
  readOHLC, readPoints, readSamples, readTree,
} from './data.js'

const TITLE_SIZE = 16
const PANEL_TITLE_SIZE = 13
const SUBTITLE_SIZE = 11
const LABEL_SIZE = 10
const LEGEND_SIZE = 10
const PANEL_GAP_X = 36
const PANEL_GAP_Y = 46
const PANEL_TITLE_HEIGHT = 24

/** Reader per chart type. */
const READERS = {
  bar: readCartesian,
  hbar: readCartesian,
  grouped_bar: readCartesian,
  stacked_bar: readCartesian,
  percent_stacked_bar: readCartesian,
  diverging_bar: readCartesian,
  line: readCartesian,
  smooth_line: readCartesian,
  step_line: readCartesian,
  area: readCartesian,
  stacked_area: readCartesian,
  dual_axis: readCartesian,
  band: readCartesian,
  lollipop: readCartesian,
  dumbbell: readCartesian,
  waterfall: readCartesian,
  progress: readCartesian,
  radar: readCartesian,
  parallel: readCartesian,
  map: readCartesian,
  histogram: readSamples,
  boxplot: readGroups,
  candlestick: readOHLC,
  scatter: readPoints,
  bubble: readPoints,
  geo_scatter: readPoints,
  heatmap: readMatrix,
  pie: readItems,
  donut: readItems,
  rose: readItems,
  funnel: readItems,
  treemap: readTree,
  sunburst: readTree,
  tree: readTree,
  sankey: readLinks,
  graph: readLinks,
  gauge: readGauge,
}

/** Chart types that consume a cartesian table. */
export const CARTESIAN_CHART_TYPES = new Set([
  'bar', 'hbar', 'grouped_bar', 'stacked_bar', 'percent_stacked_bar', 'diverging_bar',
  'line', 'smooth_line', 'step_line', 'area', 'stacked_area', 'dual_axis', 'band',
  'lollipop', 'dumbbell', 'waterfall', 'progress', 'radar', 'parallel', 'map',
])

/** Whether a type reads a category/series table. */
export function usesCartesian(type) {
  return CARTESIAN_CHART_TYPES.has(type)
}

/**
 * Normalize one cell's data by its chart type.
 * @param {string} type - chart type.
 * @param {unknown} data - caller data.
 * @returns {object} normalized shape carrying an `empty` flag.
 */
export function readCellData(type, data) {
  const reader = READERS[type]
  if (reader === undefined) throw new Error(`未知的图表类型 ${type}`)
  if (type === 'bubble') return readPoints(data, { requireSize: true })
  return reader(data)
}

function colorAt(ctx, index) {
  return ctx.style.palette[index % ctx.style.palette.length]
}

function fontOf(ctx) {
  return ctx.style.fontFamily
}

function labelRotation(count) {
  return count > 8 ? 30 : 0
}

/** Keep axis labels readable and bounded: a category axis never draws more than 20. */
function axisLabelInterval(count, budget = 20) {
  return Math.max(0, Math.ceil(count / budget) - 1)
}

/** Value labels stay on while the figure's text count stays legible and cheap. */
function valueLabelsShown(ctx, count, budget = 20) {
  return ctx.style.showValueLabels && count <= budget
}

/** Total nodes of a hierarchy fixture. */
function nodeCount(node) {
  let total = 1
  for (const child of node.children ?? []) total += nodeCount(child)
  return total
}

function axisNameStyle(ctx) {
  return { color: ctx.theme.axisText, fontSize: LABEL_SIZE, fontFamily: fontOf(ctx) }
}

function axisName(label, unit) {
  if (label !== undefined && label !== '') return unit ? `${label}（${unit}）` : label
  return unit ?? ''
}

function valueAxis(ctx, { name, gridIndex, min, max, scale = true, log = false }) {
  return {
    type: log ? 'log' : 'value',
    gridIndex,
    name,
    nameLocation: 'middle',
    nameGap: 46,
    nameRotate: 90,
    nameTextStyle: axisNameStyle(ctx),
    min,
    max,
    scale,
    splitNumber: 5,
    axisLine: { show: true, lineStyle: { color: ctx.theme.axisLine, width: 1 } },
    axisTick: { show: false },
    axisLabel: {
      color: ctx.theme.axisText, fontSize: LABEL_SIZE, fontFamily: fontOf(ctx),
      formatter: (value) => fmtNumber(value, ctx.style), hideOverlap: true,
    },
    splitLine: { show: true, lineStyle: { color: ctx.theme.grid, width: 0.5 } },
  }
}

function categoryAxis(ctx, categories, { name, gridIndex, horizontal = false, inverse = false }) {
  return {
    type: 'category',
    gridIndex,
    data: categories,
    inverse,
    name,
    nameLocation: 'middle',
    nameGap: horizontal ? 46 : 30,
    nameRotate: horizontal ? 90 : 0,
    nameTextStyle: axisNameStyle(ctx),
    boundaryGap: true,
    axisLine: { show: true, lineStyle: { color: ctx.theme.axisLine, width: 1 } },
    axisTick: { show: false },
    axisLabel: {
      color: ctx.theme.axisText, fontSize: LABEL_SIZE, fontFamily: fontOf(ctx),
      rotate: horizontal ? 0 : labelRotation(categories.length),
      interval: axisLabelInterval(categories.length), hideOverlap: true,
    },
    splitLine: { show: false },
  }
}

function timeAxis(ctx, { name, gridIndex }) {
  return {
    type: 'time',
    gridIndex,
    name,
    nameLocation: 'middle',
    nameGap: 30,
    nameTextStyle: axisNameStyle(ctx),
    axisLine: { show: true, lineStyle: { color: ctx.theme.axisLine, width: 1 } },
    axisTick: { show: false },
    axisLabel: {
      color: ctx.theme.axisText, fontSize: LABEL_SIZE, fontFamily: fontOf(ctx), hideOverlap: true,
      formatter: (value) => {
        const date = new Date(value)
        return Number.isNaN(date.getTime()) ? String(value)
          : `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`
      },
    },
    splitLine: { show: true, lineStyle: { color: ctx.theme.grid, width: 0.5 } },
  }
}

function valueLabel(ctx, position, inside = false) {
  return {
    show: ctx.style.showValueLabels,
    position,
    fontSize: LABEL_SIZE,
    fontFamily: fontOf(ctx),
    color: inside ? '#ffffff' : ctx.theme.label,
    formatter: (params) => fmtNumber(params.value, ctx.style),
  }
}

/** Add one grid plus its axes; returns absolute indices for the series. */
function addGrid(out, ctx, cell, region, { horizontal = false, secondary = false } = {}) {
  const gridIndex = out.grids.length
  out.grids.push({
    left: Math.round(region.x),
    top: Math.round(region.y),
    width: Math.round(region.w),
    height: Math.round(region.h),
    containLabel: true,
    show: false,
  })
  const xIndex = out.xAxes.length
  const yIndex = out.yAxes.length
  // The unit belongs to the quantitative axis only; a category axis names its dimension.
  const valueXName = axisName(cell.xLabel, cell.unit)
  const valueYName = axisName(cell.yLabel, cell.unit)
  if (horizontal) {
    out.xAxes.push(valueAxis(ctx, { name: valueXName, gridIndex, scale: false, log: cell.xAxisType === 'log' }))
    out.yAxes.push(categoryAxis(ctx, cell.data.categories, { name: cell.yLabel ?? '', gridIndex, horizontal: true, inverse: true }))
  } else if (cell.xAxisType === 'time') {
    out.xAxes.push(timeAxis(ctx, { name: cell.xLabel ?? '', gridIndex }))
    out.yAxes.push(valueAxis(ctx, { name: valueYName, gridIndex, scale: true, log: cell.yAxisType === 'log' }))
  } else {
    out.xAxes.push(categoryAxis(ctx, cell.data.categories, { name: cell.xLabel ?? '', gridIndex }))
    out.yAxes.push(valueAxis(ctx, {
      name: valueYName, gridIndex, scale: cell.scale === true, log: cell.yAxisType === 'log',
    }))
  }
  let y2
  if (secondary) {
    y2 = out.yAxes.length
    out.yAxes.push(valueAxis(ctx, {
      name: axisName(cell.yAxis2Name ?? cell.yLabel, cell.unit), gridIndex, scale: true,
    }))
  }
  return { grid: gridIndex, x: xIndex, y: yIndex, y2 }
}

function baseSeries(ctx, name, color) {
  return {
    name,
    color,
    itemStyle: { color },
    emphasis: { disabled: true },
    animation: false,
  }
}

/** Merge the "其他" bucket into gray when it appears. */
function pointValue(value, index, otherIndex) {
  return index === otherIndex ? { value, itemStyle: { color: OTHER_COLOR } } : value
}

/* ------------------------------------------------------------------ bars */

function buildBars(out, ctx, cell, region) {
  const horizontal = cell.type === 'hbar' || cell.type === 'progress'
  const stackMode = cell.type === 'stacked_bar' || cell.stack === 'normal'
  const percent = cell.type === 'percent_stacked_bar' || cell.stack === 'percent'
  const axes = addGrid(out, ctx, cell, region, { horizontal })
  const series = percent
    ? percentSeries(cell.data.categories, cell.data.series, ctx.style.percentDecimals)
    : cell.data.series
  const position = horizontal ? 'right' : stackMode || percent ? 'inside' : 'top'
  const labelsOn = valueLabelsShown(ctx, cell.data.categories.length)
  series.forEach((entry, seriesIndex) => {
    const color = colorAt(ctx, seriesIndex)
    out.series.push({
      ...baseSeries(ctx, entry.name, color),
      type: 'bar',
      stack: stackMode || percent ? 'total' : undefined,
      xAxisIndex: axes.x,
      yAxisIndex: axes.y,
      barMaxWidth: '60%',
      barGap: '20%',
      data: entry.data.map((value, index) => pointValue(value, index, cell.data.otherIndex)),
      label: !labelsOn ? { show: false }
        : percent
          ? {
            ...valueLabel(ctx, 'inside', true),
            formatter: (params) => (typeof params.value === 'number' && params.value >= 6
              ? `${params.value.toFixed(ctx.style.percentDecimals)}%` : ''),
          }
          : valueLabel(ctx, position, stackMode),
    })
  })
  if (cell.type === 'progress') {
    out.xAxes[axes.x].max = 100
    out.xAxes[axes.x].min = 0
    const bar = out.series[0]
    bar.label = labelsOn
      ? {
        ...valueLabel(ctx, 'right'),
        formatter: (params) => `${fmtNumber(params.value, { ...ctx.style, unit: '' })}%`,
      }
      : { show: false }
  }
  if (cell.annotations !== undefined) applyAnnotations(out, ctx, cell, axes, horizontal)
}

function percentSeries(categories, series, decimals) {
  const shares = categories.map((_, index) => percentShares(
    series.map((entry) => (Number.isFinite(entry.data[index]) ? Math.max(0, entry.data[index]) : 0)),
    decimals,
  ))
  return series.map((entry, seriesIndex) => ({
    name: entry.name,
    data: categories.map((_, index) => shares[index][seriesIndex]),
  }))
}

/* -------------------------------------------------------------- diverging */

function buildDiverging(out, ctx, cell, region) {
  const axes = addGrid(out, ctx, cell, region)
  const values = cell.data.series.flatMap((entry) => entry.data).filter((value) => Number.isFinite(value))
  const maxAbs = Math.max(1, ...values.map((value) => Math.abs(value)))
  out.yAxes[axes.y].min = -maxAbs
  out.yAxes[axes.y].max = maxAbs
  cell.data.series.forEach((entry, seriesIndex) => {
    const positive = colorAt(ctx, seriesIndex * 2)
    const negative = cell.data.series.length === 1 ? '#ad3838' : colorAt(ctx, seriesIndex * 2 + 1)
    out.series.push({
      ...baseSeries(ctx, entry.name, positive),
      type: 'bar',
      xAxisIndex: axes.x,
      yAxisIndex: axes.y,
      barMaxWidth: '60%',
      data: entry.data.map((value) => ({
        value: value ?? 0,
        itemStyle: { color: (Number.isFinite(value) ? value : 0) < 0 ? negative : positive },
      })),
      label: valueLabel(ctx, 'top'),
    })
  })
  if (cell.annotations !== undefined) applyAnnotations(out, ctx, cell, axes, false)
}

/* -------------------------------------------------------------- waterfall */

function buildWaterfall(out, ctx, cell, region) {
  const axes = addGrid(out, ctx, cell, region)
  const values = cell.data.series[0].data.map((value) => (Number.isFinite(value) ? value : 0))
  const bases = []
  const deltas = []
  let running = 0
  for (const value of values) {
    bases.push(running)
    deltas.push(value)
    running += value
  }
  const totalIndex = deltas.length
  bases.push(0)
  deltas.push(running)
  const names = [...cell.data.categories, '合计']
  out.xAxes[axes.x].data = names
  out.xAxes[axes.x].axisLabel.rotate = labelRotation(names.length)
  out.series.push({
    name: '起点',
    type: 'bar',
    stack: 'waterfall',
    xAxisIndex: axes.x,
    yAxisIndex: axes.y,
    barMaxWidth: '60%',
    itemStyle: { color: 'transparent', borderWidth: 0 },
    emphasis: { disabled: true },
    silent: true,
    data: bases,
    label: { show: false },
  })
  out.series.push({
    ...baseSeries(ctx, cell.data.series[0].name, '#287a55'),
    type: 'bar',
    stack: 'waterfall',
    xAxisIndex: axes.x,
    yAxisIndex: axes.y,
    barMaxWidth: '60%',
    data: deltas.map((value, index) => ({
      value,
      itemStyle: {
        color: index === totalIndex ? ctx.theme.axisText : value < 0 ? '#ad3838' : '#287a55',
      },
    })),
    label: {
      ...valueLabel(ctx, 'top'),
      formatter: (params) => {
        if (typeof params.value !== 'number') return ''
        const isTotal = params.dataIndex === totalIndex
        const sign = isTotal || params.value === 0 ? '' : params.value > 0 ? '+' : ''
        return `${sign}${fmtNumber(params.value, ctx.style)}`
      },
    },
  })
}

/* -------------------------------------------------------------- lollipop */

function buildLollipop(out, ctx, cell, region) {
  const axes = addGrid(out, ctx, cell, region)
  const labelsOn = valueLabelsShown(ctx, cell.data.categories.length)
  cell.data.series.forEach((entry, seriesIndex) => {
    const color = colorAt(ctx, seriesIndex)
    out.series.push({
      ...baseSeries(ctx, `${entry.name}杆`, color),
      type: 'bar',
      xAxisIndex: axes.x,
      yAxisIndex: axes.y,
      barWidth: 2,
      silent: true,
      data: entry.data.map((value) => (Number.isFinite(value) ? value : 0)),
      label: { show: false },
    })
    out.series.push({
      ...baseSeries(ctx, entry.name, color),
      type: 'scatter',
      xAxisIndex: axes.x,
      yAxisIndex: axes.y,
      symbolSize: 8,
      data: entry.data,
      label: labelsOn ? valueLabel(ctx, 'top') : { show: false },
    })
  })
}

/* --------------------------------------------------------------- dumbbell */

function buildDumbbell(out, ctx, cell, region) {
  if (cell.data.series.length !== 2) throw new Error('dumbbell 需要恰好 2 条序列（起点与终点）')
  const axes = addGrid(out, ctx, cell, region)
  const [start, end] = cell.data.series
  out.series.push({
    name: '连接线',
    type: 'custom',
    xAxisIndex: axes.x,
    yAxisIndex: axes.y,
    silent: true,
    itemStyle: { color: ctx.theme.axisLine },
    renderItem: (params, api) => {
      const from = api.coord([api.value(0), api.value(1)])
      const to = api.coord([api.value(0), api.value(2)])
      return {
        type: 'line',
        shape: { x1: from[0], y1: from[1], x2: to[0], y2: to[1] },
        style: { stroke: ctx.theme.axisLine, lineWidth: 3 },
      }
    },
    data: cell.data.categories.map((_, index) => [index, start.data[index] ?? 0, end.data[index] ?? 0]),
    label: { show: false },
  })
  const colors = [colorAt(ctx, 0), colorAt(ctx, 3)]
  const labelsOn = valueLabelsShown(ctx, cell.data.categories.length)
  ;[start, end].forEach((entry, index) => {
    out.series.push({
      ...baseSeries(ctx, entry.name, colors[index]),
      type: 'scatter',
      xAxisIndex: axes.x,
      yAxisIndex: axes.y,
      symbolSize: 9,
      data: entry.data,
      label: labelsOn ? valueLabel(ctx, index === 0 ? 'left' : 'right') : { show: false },
      z: 3,
    })
  })
}

/* ----------------------------------------------------------------- lines */

function buildLines(out, ctx, cell, region) {
  const dual = cell.type === 'dual_axis'
  const axes = addGrid(out, ctx, cell, region, { secondary: dual })
  const stack = cell.type === 'stacked_area' || cell.stack === 'normal' ? 'total' : undefined
  const smooth = cell.type === 'smooth_line'
  const step = cell.type === 'step_line'
  const area = cell.type === 'area' || cell.type === 'stacked_area'
  cell.data.series.forEach((entry, seriesIndex) => {
    const color = colorAt(ctx, seriesIndex)
    const isBar = dual && seriesIndex === 0
    const useRight = dual && seriesIndex >= 1
    const short = entry.data.length <= 6
    out.series.push({
      ...baseSeries(ctx, entry.name, color),
      type: isBar ? 'bar' : 'line',
      xAxisIndex: axes.x,
      yAxisIndex: useRight ? axes.y2 : axes.y,
      barMaxWidth: '50%',
      stack,
      smooth: smooth ? 0.35 : false,
      step: step ? 'middle' : false,
      showSymbol: !isBar && entry.data.length <= 24,
      symbol: 'circle',
      symbolSize: 4,
      lineStyle: { width: 2, color },
      areaStyle: !isBar && (area || dual) ? { color, opacity: area ? 0.18 : 0.1 } : undefined,
      data: entry.data,
      label: {
        ...valueLabel(ctx, 'top'),
        show: ctx.style.showValueLabels && (short || seriesIndex === 0),
        formatter: (params) => (short || params.dataIndex === entry.data.length - 1
          ? fmtNumber(params.value, ctx.style) : ''),
      },
    })
  })
  if (cell.annotations !== undefined) applyAnnotations(out, ctx, cell, axes, false)
}

/* ------------------------------------------------------------------ band */

function buildBand(out, ctx, cell, region) {
  if (cell.data.series.length < 2) throw new Error('band 需要 2 条序列（下界与上界）')
  const axes = addGrid(out, ctx, cell, region)
  const [lower, upper] = cell.data.series
  const color = colorAt(ctx, 0)
  const widths = upper.data.map((value, index) => {
    const low = lower.data[index]
    if (!Number.isFinite(value) || !Number.isFinite(low)) return null
    return value - low
  })
  out.series.push({
    name: '下界',
    type: 'line',
    stack: 'band',
    symbol: 'none',
    xAxisIndex: axes.x,
    yAxisIndex: axes.y,
    lineStyle: { width: 2, color },
    areaStyle: { color: 'transparent', opacity: 0 },
    emphasis: { disabled: true },
    data: lower.data,
    label: { show: false },
  })
  out.series.push({
    name: '区间',
    type: 'line',
    stack: 'band',
    symbol: 'none',
    xAxisIndex: axes.x,
    yAxisIndex: axes.y,
    lineStyle: { width: 2, color },
    areaStyle: { color, opacity: 0.22 },
    emphasis: { disabled: true },
    data: widths,
    label: { show: false },
  })
}

/* --------------------------------------------------------------- scatter */

function buildScatter(out, ctx, cell, region) {
  const { points } = cell.data
  const numericX = points.every((point) => typeof point.x === 'number')
  const gridIndex = out.grids.length
  out.grids.push({
    left: Math.round(region.x), top: Math.round(region.y), width: Math.round(region.w),
    height: Math.round(region.h), containLabel: true, show: false,
  })
  const xIndex = out.xAxes.length
  const yIndex = out.yAxes.length
  if (numericX) {
    const xs = points.map((point) => point.x)
    const span = Math.max(...xs) - Math.min(...xs)
    out.xAxes.push(valueAxis(ctx, {
      name: axisName(cell.xLabel, cell.unit), gridIndex, scale: true,
      min: span === 0 ? undefined : Math.min(...xs),
      max: span === 0 ? undefined : Math.max(...xs),
    }))
  } else {
    out.xAxes.push(categoryAxis(ctx, points.map((point) => point.x), {
      name: cell.xLabel ?? '', gridIndex,
    }))
  }
  out.yAxes.push(valueAxis(ctx, { name: axisName(cell.yLabel, cell.unit), gridIndex, scale: true }))

  if (cell.type === 'bubble') {
    const sizes = points.map((point) => point.size ?? 0)
    const minSize = Math.min(...sizes)
    const maxSize = Math.max(...sizes)
    const scale = (size) => {
      if (!Number.isFinite(size)) return 10
      if (maxSize === minSize) return 14
      return 6 + ((size - minSize) / (maxSize - minSize)) * 22
    }
    const groups = new Map()
    for (const point of points) {
      const key = point.group ?? ''
      if (!groups.has(key)) groups.set(key, [])
      groups.get(key).push(point)
    }
    let index = 0
    for (const [group, groupPoints] of groups) {
      out.series.push({
        ...baseSeries(ctx, group === '' ? '数值' : group, colorAt(ctx, index)),
        type: 'scatter',
        xAxisIndex: xIndex,
        yAxisIndex: yIndex,
        symbolSize: (value) => scale(value[2]),
        data: groupPoints.map((point) => [point.x, point.y, point.size ?? 0]),
        label: { show: false },
      })
      index += 1
    }
    return
  }

  out.series.push({
    ...baseSeries(ctx, '散点', colorAt(ctx, 0)),
    type: 'scatter',
    xAxisIndex: xIndex,
    yAxisIndex: yIndex,
    symbolSize: 7,
    data: points.map((point) => [point.x, point.y]),
    label: valueLabelsShown(ctx, points.length, 30) ? valueLabel(ctx, 'top') : { show: false },
  })
  if (cell.data.trendLine === true && numericX && points.length >= 2) {
    const fit = linearFit(points)
    if (fit !== undefined) {
      const xs = points.map((point) => point.x)
      const minX = Math.min(...xs)
      const maxX = Math.max(...xs)
      out.series.push({
        name: '趋势线',
        type: 'line',
        xAxisIndex: xIndex,
        yAxisIndex: yIndex,
        symbol: 'none',
        silent: true,
        lineStyle: { width: 1.5, type: 'dashed', color: ctx.theme.axisText },
        data: [[minX, fit.intercept + fit.slope * minX], [maxX, fit.intercept + fit.slope * maxX]],
        label: { show: false },
      })
    }
  }
}

function linearFit(points) {
  const count = points.length
  if (count < 2) return undefined
  let sumX = 0
  let sumY = 0
  let sumXY = 0
  let sumXX = 0
  for (const point of points) {
    sumX += point.x
    sumY += point.y
    sumXY += point.x * point.y
    sumXX += point.x * point.x
  }
  const denominator = count * sumXX - sumX * sumX
  if (denominator === 0) return undefined
  const slope = (count * sumXY - sumX * sumY) / denominator
  return { slope, intercept: (sumY - slope * sumX) / count }
}

/* --------------------------------------------------------------- heatmap */

function buildHeatmap(out, ctx, cell, region) {
  const { matrix, xLabels, yLabels } = cell.data
  const gridIndex = out.grids.length
  out.grids.push({
    left: Math.round(region.x), top: Math.round(region.y), width: Math.round(region.w),
    height: Math.round(region.h), containLabel: true, show: false,
  })
  const xIndex = out.xAxes.length
  const yIndex = out.yAxes.length
  out.xAxes.push(categoryAxis(ctx, xLabels, { name: axisName(cell.xLabel, cell.unit), gridIndex }))
  out.yAxes.push({
    ...categoryAxis(ctx, yLabels, { name: axisName(cell.yLabel, cell.unit), gridIndex, inverse: true }),
    axisLabel: {
      color: ctx.theme.axisText, fontSize: LABEL_SIZE, fontFamily: fontOf(ctx), interval: 'auto', hideOverlap: true,
    },
  })
  const flat = matrix.flat()
  const min = Math.min(...flat)
  const max = Math.max(...flat)
  const data = []
  for (let row = 0; row < matrix.length; row += 1) {
    for (let column = 0; column < matrix[row].length; column += 1) {
      const value = matrix[row][column]
      const ratio = max === min ? 0.5 : (value - min) / (max - min)
      data.push({
        value: [column, row, value],
        // A single label color cannot read on both ends of the ramp.
        label: { color: ratio > 0.55 ? '#ffffff' : '#1f2937' },
      })
    }
  }
  out.series.push({
    name: '数值',
    type: 'heatmap',
    xAxisIndex: xIndex,
    yAxisIndex: yIndex,
    data,
    itemStyle: { borderColor: '#ffffff', borderWidth: 0.5 },
    emphasis: { disabled: true },
    label: valueLabelsShown(ctx, matrix.length * (matrix[0]?.length ?? 0), 60)
      ? { ...valueLabel(ctx, 'inside', true), color: '#1f2937', formatter: (params) => fmtNumber(params.value[2], ctx.style) }
      : { show: false },
  })
  // ECharts requires a visualMap for a heatmap; hidden, it still provides the linear color mapping.
  out.visualMaps.push({
    show: false,
    type: 'continuous',
    min,
    max,
    dimension: 2,
    seriesIndex: out.series.length - 1,
    inRange: { color: ['#eef3f8', '#174a7a'] },
  })
  if (!ctx.panels) addColorLegend(out, ctx, region, min, max)
}

function addColorLegend(out, ctx, region, min, max) {
  const width = 96
  const height = 8
  const x = Math.round(region.x + region.w - width)
  const y = Math.round(region.y + region.h + 34)
  if (y > ctx.height - 12) return
  const steps = 24
  for (let index = 0; index < steps; index += 1) {
    out.graphics.push({
      type: 'rect',
      left: x + (width * index) / steps,
      top: y,
      shape: { width: width / steps + 0.5, height },
      style: { fill: mixColor(index / (steps - 1)) },
      silent: true,
    })
  }
  out.graphics.push({
    type: 'text', left: x, top: y + height + 3,
    style: { text: fmtNumber(min, ctx.style), fill: ctx.theme.axisText, fontSize: 9, fontFamily: fontOf(ctx) },
    silent: true,
  })
  out.graphics.push({
    type: 'text', left: x + width, top: y + height + 3,
    style: {
      text: fmtNumber(max, ctx.style), fill: ctx.theme.axisText, fontSize: 9,
      fontFamily: fontOf(ctx), textAlign: 'right',
    },
    silent: true,
  })
}

/* ------------------------------------------------------------- histogram */

function histogramBins(values, decimals) {
  const min = Math.min(...values)
  const max = Math.max(...values)
  const count = Math.max(5, Math.min(30, Math.ceil(Math.sqrt(values.length))))
  const span = max - min
  if (span === 0) {
    return { labels: [fmtNumber(min, { numberFormat: 'plain', decimals })], counts: [values.length] }
  }
  const step = span / count
  const counts = Array.from({ length: count }, () => 0)
  for (const value of values) {
    let index = Math.floor((value - min) / step)
    if (index >= count) index = count - 1
    if (index < 0) index = 0
    counts[index] += 1
  }
  const labels = counts.map((_, index) => {
    const from = min + step * index
    const to = index === count - 1 ? max : min + step * (index + 1)
    return `${from.toFixed(decimals)}–${to.toFixed(decimals)}`
  })
  return { labels, counts }
}

function buildHistogram(out, ctx, cell, region) {
  const bins = histogramBins(cell.data.values, ctx.style.decimals)
  const axes = addGrid(out, ctx, {
    ...cell,
    xAxisType: 'category',
    yAxisType: undefined,
    xLabel: cell.xLabel,
    data: { categories: bins.labels, series: [{ name: '频数', data: bins.counts }] },
  }, region)
  out.series.push({
    ...baseSeries(ctx, '频数', colorAt(ctx, 0)),
    type: 'bar',
    xAxisIndex: axes.x,
    yAxisIndex: axes.y,
    barMaxWidth: '90%',
    barCategoryGap: '8%',
    data: bins.counts,
    label: valueLabel(ctx, 'top'),
  })
  out.xAxes[axes.x].axisLabel.rotate = labelRotation(bins.labels.length)
}

/* --------------------------------------------------------------- boxplot */

function quantile(sorted, p) {
  if (sorted.length === 0) return Number.NaN
  const index = (sorted.length - 1) * p
  const lower = Math.floor(index)
  const upper = Math.ceil(index)
  if (lower === upper) return sorted[lower]
  return sorted[lower] + (sorted[upper] - sorted[lower]) * (index - lower)
}

function buildBoxplot(out, ctx, cell, region) {
  const categories = cell.data.groups.map((group) => group.name)
  const axes = addGrid(out, ctx, {
    ...cell, xAxisType: 'category', yAxisType: undefined, data: { categories },
  }, region)
  const boxData = []
  const outliers = []
  cell.data.groups.forEach((group, index) => {
    const sorted = [...group.values].sort((a, b) => a - b)
    const q1 = quantile(sorted, 0.25)
    const median = quantile(sorted, 0.5)
    const q3 = quantile(sorted, 0.75)
    const iqr = q3 - q1
    const lowFence = q1 - iqr * 1.5
    const highFence = q3 + iqr * 1.5
    const inside = sorted.filter((value) => value >= lowFence && value <= highFence)
    const low = inside.length > 0 ? inside[0] : q1
    const high = inside.length > 0 ? inside[inside.length - 1] : q3
    boxData.push([low, q1, median, q3, high])
    for (const value of sorted) {
      if (value < low || value > high) outliers.push([index, value])
    }
  })
  out.series.push({
    name: '箱线',
    type: 'boxplot',
    xAxisIndex: axes.x,
    yAxisIndex: axes.y,
    data: boxData,
    boxWidth: ['20%', '45%'],
    itemStyle: { color: 'rgba(23,74,122,0.10)', borderColor: colorAt(ctx, 0), borderWidth: 1.5 },
    emphasis: { disabled: true },
    label: { show: false },
  })
  if (outliers.length > 0) {
    out.series.push({
      name: '离群点',
      type: 'scatter',
      xAxisIndex: axes.x,
      yAxisIndex: axes.y,
      symbolSize: 5,
      itemStyle: { color: '#ad3838' },
      emphasis: { disabled: true },
      data: outliers,
      label: { show: false },
    })
  }
}

/* ------------------------------------------------------------ candlestick */

function buildCandlestick(out, ctx, cell, region) {
  const axes = addGrid(out, ctx, {
    ...cell, xAxisType: 'category', yAxisType: undefined, data: { categories: cell.data.times },
  }, region)
  out.series.push({
    name: 'K 线',
    type: 'candlestick',
    xAxisIndex: axes.x,
    yAxisIndex: axes.y,
    data: cell.data.ohlcv,
    barMaxWidth: '60%',
    itemStyle: {
      color: '#287a55', color0: '#ad3838', borderColor: '#287a55', borderColor0: '#ad3838',
    },
    emphasis: { disabled: true },
    label: { show: false },
  })
}

/* ----------------------------------------------------------------- radar */

function niceMax(value) {
  if (!Number.isFinite(value) || value <= 0) return 1
  const exponent = Math.floor(Math.log10(value))
  const base = 10 ** exponent
  for (const step of [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) {
    if (value <= step * base) return Number((step * base).toFixed(6))
  }
  return Number((10 * base).toFixed(6))
}

function buildRadar(out, ctx, cell, region) {
  const maxes = cell.data.categories.map((_, index) => Math.max(
    1, ...cell.data.series.map((entry) => (Number.isFinite(entry.data[index]) ? entry.data[index] : 0))))
  const radius = Math.max(40, Math.min(region.w, region.h) / 2 - 30)
  const radarIndex = out.radars.length
  // Many axes would collide their names; keep every n-th one.
  const nameStep = Math.max(1, Math.ceil(cell.data.categories.length / 12))
  out.radars.push({
    indicator: cell.data.categories.map((name, index) => ({
      name: index % nameStep === 0 ? name : '', max: niceMax(maxes[index]),
    })),
    center: [Math.round(region.x + region.w / 2), Math.round(region.y + region.h / 2)],
    radius: Math.round(radius),
    axisName: { color: ctx.theme.axisText, fontSize: LABEL_SIZE, fontFamily: fontOf(ctx) },
    axisLine: { lineStyle: { color: ctx.theme.grid } },
    splitLine: { lineStyle: { color: ctx.theme.grid } },
    splitArea: { show: false },
    axisTick: { show: false },
  })
  out.series.push({
    name: cell.title ?? '雷达',
    type: 'radar',
    radarIndex,
    symbolSize: 4,
    emphasis: { disabled: true },
    label: { show: false },
    data: cell.data.series.map((entry, index) => {
      const color = colorAt(ctx, index)
      return {
        name: entry.name,
        value: entry.data.map((value) => (Number.isFinite(value) ? value : 0)),
        itemStyle: { color },
        lineStyle: { color, width: 2 },
        areaStyle: { color, opacity: 0.08 },
      }
    }),
  })
}

/* -------------------------------------------------------------- parallel */

function buildParallel(out, ctx, cell, region) {
  const index = out.parallels.length
  out.parallels.push({
    left: Math.round(region.x),
    top: Math.round(region.y + 8),
    width: Math.round(region.w),
    height: Math.round(Math.max(60, region.h - 16)),
  })
  cell.data.categories.forEach((name, dimension) => {
    out.parallelAxes.push({
      dim: dimension,
      parallelIndex: index,
      name: dimension % Math.max(1, Math.ceil(cell.data.categories.length / 20)) === 0 ? name : '',
      nameLocation: 'start',
      nameTextStyle: { color: ctx.theme.axisText, fontSize: LABEL_SIZE, fontFamily: fontOf(ctx) },
      axisLine: { lineStyle: { color: ctx.theme.axisLine } },
      axisTick: { show: false },
      axisLabel: { color: ctx.theme.axisText, fontSize: LABEL_SIZE, formatter: (value) => fmtNumber(value, ctx.style) },
      splitLine: { show: false },
    })
  })
  out.series.push({
    name: '平行坐标',
    type: 'parallel',
    parallelIndex: index,
    lineStyle: { width: 1.6, opacity: 0.85 },
    emphasis: { disabled: true },
    data: cell.data.series.map((entry, seriesIndex) => ({
      name: entry.name,
      value: entry.data.map((value) => (Number.isFinite(value) ? value : 0)),
      lineStyle: { color: colorAt(ctx, seriesIndex) },
    })),
  })
}

/* ------------------------------------------------------------------- pie */

function buildPie(out, ctx, cell, region) {
  const maxSlices = 8
  let slices = cell.data.items.map((item) => ({ ...item }))
  slices.sort((a, b) => b.value - a.value)
  if (slices.length > maxSlices) {
    const rest = slices.slice(maxSlices - 1)
    slices = slices.slice(0, maxSlices - 1)
    slices.push({ name: '其他', value: rest.reduce((sum, item) => sum + item.value, 0), other: true })
  }
  const shares = percentShares(slices.map((item) => item.value), ctx.style.percentDecimals)
  const radiusBase = Math.max(30, Math.min(region.w, region.h) / 2 - 34)
  const isDonut = cell.type === 'donut'
  const rose = cell.type === 'rose'
  out.series.push({
    name: cell.title ?? '占比',
    type: 'pie',
    center: [Math.round(region.x + region.w / 2), Math.round(region.y + region.h / 2 + 10)],
    radius: rose ? [Math.round(radiusBase * 0.25), Math.round(radiusBase)]
      : isDonut ? [Math.round(radiusBase * 0.55), Math.round(radiusBase)] : Math.round(radiusBase),
    roseType: rose ? 'radius' : false,
    startAngle: 90,
    clockwise: true,
    avoidLabelOverlap: true,
    minAngle: 1,
    itemStyle: { borderColor: '#ffffff', borderWidth: 1 },
    emphasis: { disabled: true },
    label: {
      show: ctx.style.showValueLabels,
      fontSize: LABEL_SIZE,
      fontFamily: fontOf(ctx),
      color: ctx.theme.label,
      formatter: (params) => `${params.name} ${Number(params.data.share).toFixed(ctx.style.percentDecimals)}%`,
    },
    labelLine: {
      show: ctx.style.showValueLabels,
      length: 10,
      length2: 8,
      lineStyle: { color: ctx.theme.axisLine, width: 0.8 },
    },
    data: slices.map((item, index) => ({
      name: item.name,
      value: item.value,
      share: shares[index],
      itemStyle: { color: item.other === true ? OTHER_COLOR : colorAt(ctx, index), borderColor: '#ffffff', borderWidth: 1 },
    })),
  })
}

/* ---------------------------------------------------------------- funnel */

function buildFunnel(out, ctx, cell, region) {
  out.series.push({
    name: cell.title ?? '漏斗',
    type: 'funnel',
    left: Math.round(region.x + region.w * 0.1),
    top: Math.round(region.y + 10),
    width: Math.round(region.w * 0.8),
    height: Math.round(Math.max(40, region.h - 20)),
    sort: 'descending',
    gap: 2,
    minSize: '0%',
    maxSize: '100%',
    itemStyle: { borderColor: '#ffffff', borderWidth: 1 },
    emphasis: { disabled: true },
    label: {
      show: cell.data.items.length <= 12,
      position: 'inside',
      fontSize: LABEL_SIZE,
      fontFamily: fontOf(ctx),
      color: '#ffffff',
      formatter: (params) => `${params.name} ${fmtNumber(params.value, ctx.style)}`,
    },
    data: cell.data.items.map((item, index) => ({
      name: item.name,
      value: item.value,
      itemStyle: { color: colorAt(ctx, index) },
    })),
  })
}

/* ------------------------------------------------------------- hierarchy */

function buildHierarchy(out, ctx, cell, region) {
  const total = nodeCount(cell.data.tree)
  const labelsOn = total <= 60
  const colorize = (node, depth, index) => {
    const next = { ...node }
    if (depth === 1) next.itemStyle = { color: colorAt(ctx, index) }
    if (node.children !== undefined) next.children = node.children.map((child, childIndex) => colorize(child, depth + 1, childIndex))
    return next
  }
  const colored = colorize(cell.data.tree, 0, 0)
  if (cell.type === 'treemap') {
    out.series.push({
      name: cell.title ?? '矩形树',
      type: 'treemap',
      left: Math.round(region.x),
      top: Math.round(region.y),
      width: Math.round(region.w),
      height: Math.round(region.h),
      roam: false,
      nodeClick: false,
      breadcrumb: { show: false },
      itemStyle: { borderColor: '#ffffff', borderWidth: 1, gapWidth: 1 },
      emphasis: { disabled: true },
      label: {
        show: labelsOn, fontSize: LABEL_SIZE, fontFamily: fontOf(ctx), color: '#ffffff',
        formatter: (params) => `${params.name}\n${fmtNumber(params.value, ctx.style)}`,
      },
      upperLabel: { show: false },
      levels: [
        { itemStyle: { borderWidth: 0, gapWidth: 2 } },
        { itemStyle: { borderWidth: 1, gapWidth: 1 } },
        { itemStyle: { borderWidth: 1, gapWidth: 1 } },
      ],
      data: [colored],
    })
    return
  }
  if (cell.type === 'sunburst') {
    const radius = Math.max(30, Math.min(region.w, region.h) / 2 - 16)
    out.series.push({
      name: cell.title ?? '旭日',
      type: 'sunburst',
      center: [Math.round(region.x + region.w / 2), Math.round(region.y + region.h / 2 + 6)],
      radius: [0, Math.round(radius)],
      sort: null,
      nodeClick: false,
      emphasis: { disabled: true },
      itemStyle: { borderColor: '#ffffff', borderWidth: 1 },
      label: {
        show: labelsOn, fontSize: LABEL_SIZE, fontFamily: fontOf(ctx), color: '#ffffff', minAngle: 15,
      },
      data: [colored],
    })
    return
  }
  out.series.push({
    name: cell.title ?? '树',
    type: 'tree',
    left: Math.round(region.x),
    top: Math.round(region.y + 8),
    width: Math.round(region.w),
    height: Math.round(Math.max(40, region.h - 16)),
    layout: 'orthogonal',
    orient: 'LR',
    symbol: 'circle',
    symbolSize: 7,
    edgeShape: 'polyline',
    edgeForkPosition: '50%',
    initialTreeDepth: -1,
    expandAndCollapse: false,
    roam: false,
    itemStyle: { color: colorAt(ctx, 0) },
    lineStyle: { color: ctx.theme.axisLine, width: 1 },
    emphasis: { disabled: true },
    label: {
      show: total <= 40, position: 'right', fontSize: LABEL_SIZE, fontFamily: fontOf(ctx),
      color: ctx.theme.text, distance: 6,
    },
    leaves: {
      label: {
        show: total <= 40, position: 'right', fontSize: LABEL_SIZE, fontFamily: fontOf(ctx),
        color: ctx.theme.text,
      },
    },
    data: [colored],
  })
}

/* ------------------------------------------------------------------ flow */

function buildFlow(out, ctx, cell, region) {
  const labelsOn = cell.data.nodes.length <= 40
  if (cell.type === 'sankey') {
    out.series.push({
      name: cell.title ?? '桑基',
      type: 'sankey',
      left: Math.round(region.x + 12),
      top: Math.round(region.y + 12),
      width: Math.round(region.w - 24),
      height: Math.round(Math.max(40, region.h - 24)),
      nodeWidth: 12,
      nodeGap: 12,
      layoutIterations: 32,
      nodeAlign: 'justify',
      emphasis: { disabled: true },
      label: { show: labelsOn, fontSize: LABEL_SIZE, fontFamily: fontOf(ctx), color: ctx.theme.text },
      lineStyle: { color: 'gradient', opacity: 0.35, curveness: 0.5 },
      itemStyle: { borderWidth: 0 },
      data: cell.data.nodes.map((node, index) => ({
        name: node.name,
        itemStyle: { color: colorAt(ctx, index % 5) },
      })),
      links: cell.data.links,
    })
    return
  }
  out.series.push({
    name: cell.title ?? '关系',
    type: 'graph',
    layout: 'circular',
    circular: { rotateLabel: false },
    center: [Math.round(region.x + region.w / 2), Math.round(region.y + region.h / 2)],
    symbolSize: 12,
    roam: false,
    draggable: false,
    emphasis: { disabled: true },
    label: { show: labelsOn, fontSize: LABEL_SIZE, fontFamily: fontOf(ctx), color: ctx.theme.text },
    lineStyle: { color: ctx.theme.axisLine, width: 1, curveness: 0 },
    itemStyle: { color: colorAt(ctx, 0) },
    data: cell.data.nodes.map((node, index) => ({
      name: node.name,
      symbolSize: 12,
      itemStyle: { color: colorAt(ctx, index % 5) },
    })),
    links: cell.data.links,
  })
}

/* ----------------------------------------------------------------- gauge */

function buildGauge(out, ctx, cell, region) {
  const { value, name, min, max } = cell.data
  out.series.push({
    name: name ?? cell.title ?? '指标',
    type: 'gauge',
    min,
    max,
    center: [Math.round(region.x + region.w / 2), Math.round(region.y + region.h / 2 + 12)],
    radius: Math.round(Math.max(40, Math.min(region.w, region.h) / 2 - 30)),
    startAngle: 210,
    endAngle: -30,
    splitNumber: 4,
    axisLine: { lineStyle: { width: 10, color: [[0.75, colorAt(ctx, 0)], [1, '#cbd5e1']] } },
    axisTick: { show: false },
    splitLine: { length: 8, lineStyle: { color: ctx.theme.axisLine, width: 1 } },
    axisLabel: {
      color: ctx.theme.axisText, fontSize: LABEL_SIZE, fontFamily: fontOf(ctx), distance: 12,
      formatter: (tick) => fmtNumber(tick, ctx.style),
    },
    pointer: { width: 4, length: '58%', itemStyle: { color: ctx.theme.axisText } },
    anchor: { show: true, size: 8, itemStyle: { color: ctx.theme.axisText } },
    title: {
      show: name !== undefined, offsetCenter: [0, '78%'], fontSize: LABEL_SIZE,
      fontFamily: fontOf(ctx), color: ctx.theme.axisText,
    },
    detail: {
      offsetCenter: [0, '30%'], fontSize: 22, fontWeight: 'bold',
      fontFamily: fontOf(ctx), color: ctx.theme.text,
      formatter: (tick) => fmtNumber(tick, ctx.style),
    },
    data: [{ value, name: name ?? '' }],
    emphasis: { disabled: true },
  })
}

/* ------------------------------------------------------------------- map */

function buildMap(out, ctx, cell, region, geoJSON) {
  const mapName = 'chart-image-map'
  ctx.echarts.registerMap(mapName, geoJSON)
  if (cell.type === 'map') {
    const values = cell.data.series[0].data.map((value) => (Number.isFinite(value) ? value : 0))
    const min = Math.min(...values)
    const max = Math.max(...values)
    out.series.push({
      name: cell.title ?? '地图',
      type: 'map',
      map: mapName,
      left: Math.round(region.x),
      top: Math.round(region.y),
      width: Math.round(region.w),
      height: Math.round(region.h),
      roam: false,
      selectedMode: false,
      itemStyle: { areaColor: '#f1f5f9', borderColor: '#cbd5e1', borderWidth: 0.6 },
      emphasis: { disabled: true },
      label: { show: false },
      data: cell.data.categories.map((name, index) => ({
        name,
        value: values[index],
        itemStyle: {
          areaColor: max === min ? mixColor(0.5) : mixColor((values[index] - min) / (max - min)),
        },
      })),
    })
    if (!ctx.panels) addColorLegend(out, ctx, region, min, max)
    return
  }
  out.geos.push({
    map: mapName,
    roam: false,
    left: Math.round(region.x),
    top: Math.round(region.y),
    width: Math.round(region.w),
    height: Math.round(region.h),
    itemStyle: { areaColor: '#f1f5f9', borderColor: '#cbd5e1', borderWidth: 0.6 },
    emphasis: { disabled: true },
    label: { show: false },
  })
  out.series.push({
    name: cell.title ?? '地图散点',
    type: 'scatter',
    coordinateSystem: 'geo',
    geoIndex: out.geos.length - 1,
    symbolSize: 8,
    itemStyle: { color: colorAt(ctx, 0), opacity: 0.85 },
    emphasis: { disabled: true },
    label: { show: false },
    data: cell.data.points.map((point) => [point.lng ?? point.x, point.lat ?? point.y, point.size ?? 1]),
  })
}

/* ------------------------------------------------------------ annotations */

function applyAnnotations(out, ctx, cell, axes, horizontal) {
  const series = out.series[out.series.length - 1]
  if (series === undefined) return
  const annotations = cell.annotations
  const values = []
  for (const entry of out.series) {
    if (!Array.isArray(entry.data)) continue
    for (const point of entry.data) {
      const numeric = typeof point === 'object' && point !== null ? point.value : point
      if (typeof numeric === 'number' && Number.isFinite(numeric)) values.push(numeric)
    }
  }
  const lines = []
  if (annotations.mean === true && values.length > 0) {
    const mean = values.reduce((sum, value) => sum + value, 0) / values.length
    lines.push({ value: mean, label: `均值 ${fmtNumber(mean, ctx.style)}`, color: ctx.theme.axisText })
  } else if (typeof annotations.mean === 'number') {
    lines.push({ value: annotations.mean, label: `均值 ${fmtNumber(annotations.mean, ctx.style)}`, color: ctx.theme.axisText })
  }
  if (typeof annotations.target === 'number') {
    lines.push({ value: annotations.target, label: `目标 ${fmtNumber(annotations.target, ctx.style)}`, color: '#287a55' })
  }
  if (typeof annotations.threshold === 'number') {
    lines.push({ value: annotations.threshold, label: `阈值 ${fmtNumber(annotations.threshold, ctx.style)}`, color: '#ad3838' })
  }
  if (lines.length > 0) {
    series.markLine = {
      symbol: 'none',
      silent: true,
      data: lines.map((line) => (horizontal
        ? { xAxis: line.value, lineStyle: { color: line.color, type: 'dashed', width: 1 }, label: { formatter: line.label, fontSize: 9, color: line.color } }
        : { yAxis: line.value, lineStyle: { color: line.color, type: 'dashed', width: 1 }, label: { formatter: line.label, fontSize: 9, color: line.color } })),
    }
  }
  const area = annotations.area
  let from
  let to
  if (Array.isArray(area) && area.length === 2) [from, to] = area
  else if (area !== null && typeof area === 'object') [from, to] = [area.from, area.to]
  if (typeof from === 'number' && typeof to === 'number') {
    const lower = Math.min(from, to)
    const upper = Math.max(from, to)
    series.markArea = {
      silent: true,
      itemStyle: { color: 'rgba(23,74,122,0.07)' },
      data: [[
        horizontal ? { xAxis: lower } : { yAxis: lower },
        horizontal ? { xAxis: upper } : { yAxis: upper },
      ]],
    }
  }
}

/* ------------------------------------------------------------- assembly */

function emptyCellGraphic(out, ctx, region) {
  out.graphics.push({
    type: 'text',
    left: Math.round(region.x + region.w / 2 - 36),
    top: Math.round(region.y + region.h / 2 - 8),
    style: { text: '无可绘制数据', fill: ctx.theme.empty, fontSize: 12, fontFamily: fontOf(ctx) },
    silent: true,
  })
}

function dispatch(out, ctx, cell, region) {
  // Each cell may carry its own unit, so every formatter sees a cell-scoped style.
  const cellCtx = { ...ctx, style: { ...ctx.style, unit: cell.unit ?? '' } }
  if (cell.empty === true) {
    emptyCellGraphic(out, cellCtx, region)
    return
  }
  switch (cell.type) {
    case 'bar':
    case 'grouped_bar':
    case 'hbar':
    case 'progress':
    case 'stacked_bar':
    case 'percent_stacked_bar':
      buildBars(out, cellCtx, cell, region)
      break
    case 'diverging_bar':
      buildDiverging(out, cellCtx, cell, region)
      break
    case 'waterfall':
      buildWaterfall(out, cellCtx, cell, region)
      break
    case 'lollipop':
      buildLollipop(out, cellCtx, cell, region)
      break
    case 'dumbbell':
      buildDumbbell(out, cellCtx, cell, region)
      break
    case 'line':
    case 'smooth_line':
    case 'step_line':
    case 'area':
    case 'stacked_area':
    case 'dual_axis':
      buildLines(out, cellCtx, cell, region)
      break
    case 'band':
      buildBand(out, cellCtx, cell, region)
      break
    case 'scatter':
    case 'bubble':
      buildScatter(out, cellCtx, cell, region)
      break
    case 'heatmap':
      buildHeatmap(out, cellCtx, cell, region)
      break
    case 'histogram':
      buildHistogram(out, cellCtx, cell, region)
      break
    case 'boxplot':
      buildBoxplot(out, cellCtx, cell, region)
      break
    case 'candlestick':
      buildCandlestick(out, cellCtx, cell, region)
      break
    case 'radar':
      buildRadar(out, cellCtx, cell, region)
      break
    case 'parallel':
      buildParallel(out, cellCtx, cell, region)
      break
    case 'pie':
    case 'donut':
    case 'rose':
      buildPie(out, cellCtx, cell, region)
      break
    case 'funnel':
      buildFunnel(out, cellCtx, cell, region)
      break
    case 'treemap':
    case 'sunburst':
    case 'tree':
      buildHierarchy(out, cellCtx, cell, region)
      break
    case 'sankey':
    case 'graph':
      buildFlow(out, cellCtx, cell, region)
      break
    case 'gauge':
      buildGauge(out, cellCtx, cell, region)
      break
    case 'map':
    case 'geo_scatter':
      if (cell.geoJSON === undefined) {
        throw new Error('map / geo_scatter 需要调用方提供 data.geoJSON 边界数据，插件不联网抓取边界')
      }
      buildMap(out, cellCtx, cell, region, cell.geoJSON)
      break
    default:
      throw new Error(`未知的图表类型 ${cell.type}`)
  }
}

function legendOption(ctx, seriesNames) {
  const mode = ctx.style.legend
  if (mode === 'none') return undefined
  // Automatic legends only clarify multi-series figures; in a panel figure each
  // cell carries its own title, so an implicit legend would mix unrelated names.
  if (mode === 'auto' && (seriesNames.length < 2 || ctx.panels)) return undefined
  const base = {
    show: true,
    type: 'plain',
    icon: 'roundRect',
    itemWidth: 10,
    itemHeight: 6,
    itemGap: 12,
    borderWidth: 0,
    backgroundColor: 'transparent',
    textStyle: { fontSize: LEGEND_SIZE, color: ctx.theme.axisText, fontFamily: fontOf(ctx) },
    selectedMode: false,
    animation: false,
    data: seriesNames,
  }
  if (mode === 'right') return { ...base, orient: 'vertical', right: 12, top: 'middle' }
  return { ...base, orient: 'horizontal', right: ctx.margins.right, top: 20 }
}

function emptyFigureOption(ctx, figure) {
  return {
    backgroundColor: figure.style.backgroundColor,
    animation: false,
    textStyle: { fontFamily: fontOf(ctx), fontSize: LABEL_SIZE, color: ctx.theme.text },
    title: [{
      text: figure.title,
      subtext: figure.subtitle ?? '',
      left: ctx.margins.left,
      top: 18,
      itemGap: 6,
      textStyle: { fontSize: TITLE_SIZE, fontWeight: 'bold', color: ctx.theme.title, fontFamily: fontOf(ctx) },
      subtextStyle: { fontSize: SUBTITLE_SIZE, color: ctx.theme.subtitle, fontFamily: fontOf(ctx) },
    }],
    graphic: [{
      type: 'text',
      left: Math.round(figure.width / 2 - 36),
      top: Math.round(figure.height / 2),
      style: { text: '无可绘制数据', fill: ctx.theme.empty, fontSize: 13, fontFamily: fontOf(ctx) },
      silent: true,
    }],
    series: [],
  }
}

/**
 * Build one complete figure option plus its emptiness flag.
 * @param {object} figure - styled figure description: cells, style, width, height, title, subtitle, cols, echarts.
 * @returns {{option: object, empty: boolean}} ECharts option and whether every cell was empty.
 */
export function buildFigure(figure) {
  const ctx = {
    style: figure.style,
    theme: themeTokens(figure.style.theme),
    palette: figure.style.palette,
    width: figure.width,
    height: figure.height,
    panels: figure.panels === true,
    margins: marginsFor(figure.width, figure.height),
    echarts: figure.echarts,
  }
  if (figure.cells.length === 0) return { option: emptyFigureOption(ctx, figure), empty: true }
  const everyEmpty = figure.cells.every((cell) => cell.empty === true)
  if (everyEmpty) return { option: emptyFigureOption(ctx, figure), empty: true }

  const out = {
    titles: [], grids: [], xAxes: [], yAxes: [], series: [],
    radars: [], geos: [], parallels: [], parallelAxes: [], graphics: [], visualMaps: [],
  }
  const margins = ctx.margins
  out.titles.push({
    text: figure.title,
    subtext: figure.subtitle ?? '',
    left: margins.left,
    top: 18,
    itemGap: 6,
    textStyle: { fontSize: TITLE_SIZE, fontWeight: 'bold', color: ctx.theme.title, fontFamily: fontOf(ctx) },
    subtextStyle: { fontSize: SUBTITLE_SIZE, color: ctx.theme.subtitle, fontFamily: fontOf(ctx) },
  })

  const area = {
    x: margins.left,
    y: margins.top,
    w: Math.max(80, figure.width - margins.left - margins.right),
    h: Math.max(80, figure.height - margins.top - margins.bottom),
  }
  const cells = figure.cells
  const cols = Math.max(1, figure.cols ?? 1)
  const rows = Math.max(1, Math.ceil(cells.length / cols))
  cells.forEach((cell, index) => {
    let region
    if (cells.length === 1) {
      region = { ...area }
    } else {
      const column = index % cols
      const row = Math.floor(index / cols)
      const cellWidth = (area.w - PANEL_GAP_X * (cols - 1)) / cols
      const cellHeight = (area.h - PANEL_GAP_Y * (rows - 1)) / rows
      const frame = {
        x: area.x + column * (cellWidth + PANEL_GAP_X),
        y: area.y + row * (cellHeight + PANEL_GAP_Y),
        w: cellWidth,
        h: cellHeight,
      }
      if (cell.title !== undefined && cell.title !== '') {
        out.titles.push({
          text: cell.title,
          left: Math.round(frame.x),
          top: Math.round(frame.y - 2),
          textStyle: {
            fontSize: PANEL_TITLE_SIZE, fontWeight: 'bold',
            color: ctx.theme.title, fontFamily: fontOf(ctx),
          },
        })
      }
      region = {
        x: frame.x + (cell.yLabel ? 56 : 0),
        y: frame.y + PANEL_TITLE_HEIGHT,
        w: frame.w - (cell.yLabel ? 56 : 0),
        h: frame.h - PANEL_TITLE_HEIGHT - (cell.xLabel ? 16 : 0),
      }
    }
    dispatch(out, ctx, cell, region)
  })

  const option = {
    backgroundColor: figure.style.backgroundColor,
    animation: false,
    textStyle: { fontFamily: fontOf(ctx), fontSize: LABEL_SIZE, color: ctx.theme.text },
    color: ctx.palette,
    tooltip: { show: false },
    title: out.titles,
    series: out.series,
  }
  if (out.grids.length > 0) option.grid = out.grids
  if (out.xAxes.length > 0) option.xAxis = out.xAxes
  if (out.yAxes.length > 0) option.yAxis = out.yAxes
  if (out.radars.length > 0) option.radar = out.radars
  if (out.parallels.length > 0) {
    option.parallel = out.parallels
    option.parallelAxis = out.parallelAxes
  }
  if (out.geos.length > 0) option.geo = out.geos
  if (out.visualMaps.length > 0) option.visualMap = out.visualMaps
  if (out.graphics.length > 0) option.graphic = out.graphics
  const names = [...new Set(out.series.map((entry) => entry.name).filter((name) => typeof name === 'string'))]
  const legend = legendOption(ctx, names)
  if (legend !== undefined) option.legend = legend
  return { option, empty: false }
}

export { DEFAULT_FONT }
