/**
 * Argument normalization: every style option and every data cell becomes a
 * fully validated figure description, so the renderer never re-validates.
 */

import { ArgError, applySortTopN, readPanels } from './data.js'
import { readCellData, usesCartesian } from './charts.js'
import {
  BASE_HEIGHT, BASE_WIDTH, CHART_TYPES, DEFAULT_FONT, intOption, numberOption, resolvePalette,
} from './format.js'

const AXIS_TYPES = ['category', 'time', 'log']

/** Types that draw a numeric scope on their value axis (start away from zero). */
const LINE_LIKE = new Set([
  'line', 'smooth_line', 'step_line', 'area', 'stacked_area', 'dual_axis', 'band', 'lollipop', 'dumbbell',
])

export function enumOption(value, allowed, fallback, field) {
  if (value === undefined || value === null) return fallback
  if (typeof value !== 'string' || !allowed.includes(value)) {
    throw new ArgError(field, `必须是 ${allowed.join(' / ')} 之一，收到 ${JSON.stringify(value)}`)
  }
  return value
}

function textOption(value, field) {
  if (value === undefined || value === null) return undefined
  if (typeof value !== 'string') throw new ArgError(field, '必须是字符串')
  return value
}

function boolOption(value, fallback, field) {
  if (value === undefined || value === null) return fallback
  if (typeof value !== 'boolean') throw new ArgError(field, '必须是布尔值')
  return value
}

/** Range-checked integer with the failing field named in the diagnostic. */
function intField(value, min, max, fallback, field) {
  try {
    return intOption(value, min, max, fallback)
  } catch (error) {
    throw new ArgError(field, error instanceof Error ? error.message : String(error))
  }
}

/** Range-checked number with the failing field named in the diagnostic. */
function numberField(value, min, max, fallback, field) {
  try {
    return numberOption(value, min, max, fallback)
  } catch (error) {
    throw new ArgError(field, error instanceof Error ? error.message : String(error))
  }
}

const COLOR_PATTERN = /^(transparent|#[0-9a-f]{3,8}|(?:rgb|rgba|hsl|hsla)\([0-9.,%\s/]+\)|[a-z]{3,24})$/i

function normalizeAnnotations(value) {
  if (value === undefined || value === null) return undefined
  if (typeof value !== 'object' || Array.isArray(value)) throw new ArgError('annotations', '必须是对象')
  const result = {}
  if (value.mean !== undefined) {
    if (typeof value.mean === 'boolean' || (typeof value.mean === 'number' && Number.isFinite(value.mean))) {
      result.mean = value.mean
    } else {
      throw new ArgError('annotations.mean', '必须是布尔值或数字')
    }
  }
  for (const key of ['target', 'threshold']) {
    if (value[key] === undefined) continue
    if (typeof value[key] !== 'number' || !Number.isFinite(value[key])) {
      throw new ArgError(`annotations.${key}`, '必须是数字')
    }
    result[key] = value[key]
  }
  if (value.area !== undefined) {
    if (Array.isArray(value.area) && value.area.length === 2) result.area = value.area
    else if (value.area !== null && typeof value.area === 'object') result.area = value.area
    else throw new ArgError('annotations.area', '必须是 [下限,上限] 或 {from,to}')
  }
  return result
}

/**
 * Validate every style argument and merge it with the plugin defaults.
 * @param {object} args - tool arguments.
 * @param {object} config - resolved plugin config.
 * @returns {object} normalized style.
 */
export function normalizeStyle(args, config) {
  const width = intField(args.width, 320, 4800, Number(config.width) || BASE_WIDTH, 'width')
  const height = intField(args.height, 240, 4800, Number(config.height) || BASE_HEIGHT, 'height')
  const pixelRatio = numberField(args.pixelRatio, 1, 4, Number(config.pixelRatio) || 2, 'pixelRatio')
  const decimals = intField(args.decimals, 0, 4, 0, 'decimals')
  const backgroundColor = args.backgroundColor === undefined || args.backgroundColor === null
    ? '#ffffff'
    : String(args.backgroundColor)
  if (!COLOR_PATTERN.test(backgroundColor)) {
    throw new ArgError('backgroundColor', `不是有效颜色：${backgroundColor}`)
  }
  let palette
  try {
    palette = resolvePalette(args.palette)
  } catch (error) {
    throw new ArgError('palette', error instanceof Error ? error.message : String(error))
  }
  return {
    width,
    height,
    pixelRatio,
    decimals,
    percentDecimals: decimals > 0 ? decimals : 1,
    numberFormat: enumOption(args.numberFormat, ['plain', 'thousand', 'percent'], 'thousand', 'numberFormat'),
    fontFamily: textOption(args.fontFamily, 'fontFamily') ?? config.fontFamily ?? DEFAULT_FONT,
    backgroundColor,
    theme: enumOption(args.theme, ['default', 'print'], 'default', 'theme'),
    legend: enumOption(args.legend, ['auto', 'top', 'right', 'none'], 'auto', 'legend'),
    showValueLabels: boolOption(args.showValueLabels, true, 'showValueLabels'),
    sort: enumOption(args.sort, ['none', 'asc', 'desc'], 'none', 'sort'),
    topN: args.topN === undefined ? undefined : intField(args.topN, 1, 100, undefined, 'topN'),
    stack: enumOption(args.stack, ['none', 'normal', 'percent'], 'none', 'stack'),
    xAxisType: enumOption(args.xAxisType, AXIS_TYPES, 'category', 'xAxisType'),
    yAxisType: enumOption(args.yAxisType, AXIS_TYPES, 'none', 'yAxisType'),
    yAxis2Name: textOption(args.yAxis2Name, 'yAxis2Name'),
    palette,
    annotations: normalizeAnnotations(args.annotations),
    format: enumOption(args.format, ['png', 'svg'], 'png', 'format'),
    outputPath: textOption(args.outputPath, 'outputPath'),
    unit: textOption(args.unit, 'unit'),
  }
}

/** One cell: normalized data plus the style fields the builders read. */
function makeCell({ type, data, title, xLabel, yLabel, unit, style, field }) {
  let normalized
  try {
    normalized = readCellData(type, data)
  } catch (error) {
    if (error instanceof ArgError && field !== undefined) {
      throw new ArgError(error.field.replace(/^data/, field), error.message.slice(error.message.indexOf(':') + 2))
    }
    throw error
  }
  let shape = normalized
  if (usesCartesian(type) && type !== 'waterfall') {
    shape = { ...normalized, ...applySortTopN(normalized, { sort: style.sort, topN: style.topN }) }
  }
  if (type === 'map' || type === 'geo_scatter') {
    const geoJSON = data !== null && typeof data === 'object' ? data.geoJSON : undefined
    if (geoJSON === null || typeof geoJSON !== 'object' || Array.isArray(geoJSON)) {
      throw new ArgError('data.geoJSON', `${type} 需要调用方提供 GeoJSON 边界（不联网抓取），请在 data.geoJSON 传入`)
    }
  }
  return {
    type,
    data: shape,
    title,
    xLabel,
    yLabel,
    unit,
    xAxisType: style.xAxisType,
    yAxisType: style.yAxisType === 'none' ? undefined : style.yAxisType,
    yAxis2Name: style.yAxis2Name,
    stack: style.stack,
    scale: LINE_LIKE.has(type),
    annotations: style.annotations,
    empty: normalized.empty === true,
    geoJSON: data !== null && typeof data === 'object' ? data.geoJSON : undefined,
  }
}

/** A time axis needs parseable labels; report the offending index. */
function assertTimeLabels(data) {
  if (!Array.isArray(data.labels) && !Array.isArray(data.categories)) return
  const key = Array.isArray(data.categories) ? 'categories' : 'labels'
  data[key].forEach((label, index) => {
    if (Number.isNaN(Date.parse(String(label)))) {
      throw new ArgError(`data.${key}[${index}]`, `time 轴需要可解析的日期字符串，收到 ${JSON.stringify(label)}`)
    }
  })
}

/** A log axis cannot show non-positive values. */
function assertPositive(data) {
  const values = []
  if (Array.isArray(data.values)) values.push(...data.values)
  if (Array.isArray(data.series)) for (const entry of data.series) if (Array.isArray(entry?.data)) values.push(...entry.data)
  for (const value of values) {
    if (typeof value === 'number' && Number.isFinite(value) && value <= 0) {
      throw new ArgError('data', `log 轴要求所有数值大于 0，收到 ${value}`)
    }
  }
}

/**
 * Build the figure cells: one chart, or the panels list.
 * @param {object} args - tool arguments.
 * @param {object} style - normalized style.
 * @returns {{cells:object[], cols:number, panels?:number}} figure cells.
 */
export function buildCells(args, style) {
  const data = args.data
  if (data === null || data === undefined || typeof data !== 'object' || Array.isArray(data)) {
    throw new ArgError('data', '必须是对象')
  }
  const requestedPanels = args.chartType === 'panels'
  if (requestedPanels && !Array.isArray(data.panels)) {
    throw new ArgError('data.panels', 'chartType 为 panels 时必须提供子图数组')
  }
  if (requestedPanels || Array.isArray(data.panels)) {
    const wrapper = readPanels(data)
    const cells = wrapper.panels.map((panel, index) => {
      const field = `data.panels[${index}]`
      const type = enumOption(panel.chartType, CHART_TYPES, undefined, `${field}.chartType`)
      return makeCell({
        type,
        data: panel.data,
        title: panel.title,
        xLabel: panel.xLabel ?? args.xLabel,
        yLabel: panel.yLabel ?? args.yLabel,
        unit: panel.unit ?? style.unit,
        style,
        field: `${field}.data`,
      })
    })
    return { cells, cols: wrapper.cols, panels: cells.length }
  }

  const type = enumOption(args.chartType, CHART_TYPES, undefined, 'chartType')
  if (type === undefined) {
    throw new ArgError('chartType', '不能为空；如果画多子图，请在 data.panels 中给出每个子图的 chartType')
  }
  if (style.xAxisType === 'time') assertTimeLabels(data)
  if (style.yAxisType === 'log') assertPositive(data)
  const cell = makeCell({
    type,
    data,
    title: args.title,
    xLabel: textOption(args.xLabel, 'xLabel'),
    yLabel: textOption(args.yLabel, 'yLabel'),
    unit: style.unit,
    style,
  })
  return { cells: [cell], cols: 1 }
}

/**
 * Turn tool arguments into a validated, render-ready figure.
 * @param {object} args - tool arguments.
 * @param {object} config - resolved plugin config.
 * @returns {{style:object, figure:object, panels:number|undefined}} prepared figure.
 */
export function prepareFigure(args, config) {
  const style = normalizeStyle(args, config)
  const title = typeof args.title === 'string' ? args.title.trim() : ''
  if (title === '') throw new ArgError('title', '不能为空')
  const { cells, cols, panels } = buildCells(args, style)
  return {
    style,
    panels,
    figure: {
      title,
      subtitle: textOption(args.subtitle, 'subtitle'),
      cells,
      cols,
      panels: panels !== undefined,
      style,
      width: style.width,
      height: style.height,
    },
  }
}
