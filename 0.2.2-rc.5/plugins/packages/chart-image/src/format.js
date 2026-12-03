/**
 * Shared visual constants, number formatting, palette handling and filename helpers.
 * All layout numbers are defined against the 1600x900 baseline from the delivery spec.
 */

export const BASE_WIDTH = 1600
export const BASE_HEIGHT = 900

/** Spec §6 default palette, in fixed order for reproducible output. */
export const PALETTE = [
  '#174a7a', '#245f96', '#9a6500', '#ad3838', '#287a55',
  '#657286', '#4b7bab', '#b8873a', '#7a4b8a', '#3f6b5a',
]

/** Aggregated "其他" category color; never part of the rotation. */
export const OTHER_COLOR = '#cbd5e1'

/** Default font stack: Windows, macOS, then generic CJK fallbacks.
 * Single quotes keep the stack valid inside ECharts' inline style attribute. */
export const DEFAULT_FONT = "'Microsoft YaHei','PingFang SC','Noto Sans CJK SC','Source Han Sans SC',sans-serif"

/** Baseline margins in pixels at 1600x900. */
const MARGINS = { top: 72, right: 48, bottom: 64, left: 88 }

/** Semantic colors of each theme. */
const THEMES = {
  default: {
    title: '#0f172a',
    subtitle: '#657286',
    text: '#0f172a',
    axisText: '#657286',
    axisLine: '#cbd5e1',
    grid: '#e2e8f0',
    label: '#475569',
    empty: '#94a3b8',
  },
  print: {
    title: '#111827',
    subtitle: '#4b5563',
    text: '#111827',
    axisText: '#4b5563',
    axisLine: '#9ca3af',
    grid: '#e5e7eb',
    label: '#374151',
    empty: '#9ca3af',
  },
}

/** Chart types that draw a quantitative axis. */
export const AXIS_TYPES = new Set(['category', 'time', 'log'])

/** All accepted chart types, grouped for documentation and validation. */
export const CHART_TYPES = [
  'bar', 'hbar', 'grouped_bar', 'stacked_bar', 'percent_stacked_bar', 'diverging_bar',
  'radar', 'lollipop', 'dumbbell',
  'line', 'smooth_line', 'step_line', 'area', 'stacked_area', 'dual_axis', 'band', 'candlestick',
  'pie', 'donut', 'rose', 'waterfall', 'funnel', 'treemap', 'sunburst',
  'histogram', 'boxplot', 'scatter', 'bubble', 'heatmap', 'parallel',
  'sankey', 'graph', 'tree', 'gauge', 'progress', 'map', 'geo_scatter',
]

/** What the tool accepts: every chart type plus the multi-panel figure. */
export const CHART_TYPE_CHOICES = [...CHART_TYPES, 'panels']

/** Chart types whose data is a category/series table. */
export const CARTESIAN_TYPES = new Set([
  'bar', 'hbar', 'grouped_bar', 'stacked_bar', 'percent_stacked_bar', 'diverging_bar',
  'line', 'smooth_line', 'step_line', 'area', 'stacked_area', 'dual_axis', 'band',
  'lollipop', 'dumbbell', 'waterfall', 'progress', 'histogram', 'boxplot',
  'candlestick', 'scatter', 'bubble', 'heatmap', 'parallel', 'radar', 'map', 'geo_scatter',
])

/** Chart types that render one slice list. */
export const PIE_TYPES = new Set(['pie', 'donut', 'rose', 'funnel'])

/**
 * Theme token lookup.
 * @param {string} theme - "default" or "print".
 * @returns {typeof THEMES.default} resolved color tokens.
 */
export function themeTokens(theme) {
  return THEMES[theme] ?? THEMES.default
}

/**
 * Scale the baseline margins with the canvas size.
 * @param {number} width - canvas width in logical pixels.
 * @param {number} height - canvas height in logical pixels.
 * @returns {{left:number,right:number,top:number,bottom:number}} scaled margins.
 */
export function marginsFor(width, height) {
  const sx = width / BASE_WIDTH
  const sy = height / BASE_HEIGHT
  return {
    left: Math.round(MARGINS.left * sx),
    right: Math.round(MARGINS.right * sx),
    top: Math.round(MARGINS.top * sy),
    bottom: Math.round(MARGINS.bottom * sy),
  }
}

/** A CSS color we are willing to hand to the renderer. */
const COLOR_PATTERN = /^(#[0-9a-f]{3,8}|(?:rgb|rgba|hsl|hsla)\([0-9.,%\s/]+\)|[a-z]{3,24})$/i

/**
 * Validate and resolve the palette: a custom list is used verbatim, otherwise
 * the spec palette.
 * @param {unknown} custom - caller palette.
 * @returns {string[]} at most 10 usable colors.
 * @throws {Error} when a color is not a recognizable CSS color.
 */
export function resolvePalette(custom) {
  if (custom === undefined || custom === null) return [...PALETTE]
  if (!Array.isArray(custom)) throw new Error('必须是字符串数组')
  if (custom.length === 0) throw new Error('不能为空数组')
  if (custom.length > 10) throw new Error('最多 10 色')
  return custom.map((entry, index) => {
    if (typeof entry !== 'string' || !COLOR_PATTERN.test(entry.trim())) {
      throw new Error(`[${index}] 不是有效颜色: ${String(entry)}`)
    }
    return entry.trim()
  })
}

/**
 * Format one number for axis ticks, value labels and pie shares.
 * `percent` only appends a percent sign; it never converts plain values.
 * @param {number|null|undefined} value - value to format.
 * @param {{numberFormat?: string, decimals?: number, unit?: string}} options - formatting options.
 * @returns {string} formatted text, or "" for a non-finite value.
 */
export function fmtNumber(value, options = {}) {
  const { numberFormat = 'thousand', decimals = 0, unit = '' } = options
  if (typeof value !== 'number' || !Number.isFinite(value)) return ''
  const negative = value < 0
  let text = Math.abs(value).toFixed(decimals)
  if (numberFormat === 'thousand') {
    const [integer, fraction] = text.split('.')
    text = integer.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (fraction ? `.${fraction}` : '')
  }
  const body = numberFormat === 'percent' ? `${text}%` : `${text}${unit}`
  return negative ? `-${body}` : body
}

/**
 * Split values into percentages that sum to exactly 100 at the requested
 * precision, using the largest-remainder method so pie and stacked bars never
 * print 99.9% or 100.1%.
 * @param {number[]} values - non-negative values.
 * @param {number} decimals - decimal places, 0..3.
 * @returns {number[]} percentages aligned with `values`.
 */
export function percentShares(values, decimals = 1) {
  const factor = 10 ** Math.max(0, Math.min(3, Math.round(decimals)))
  const total = values.reduce((sum, value) => sum + (Number.isFinite(value) && value > 0 ? value : 0), 0)
  if (total <= 0) return values.map(() => 0)
  const raw = values.map((value) => (Number.isFinite(value) && value > 0 ? (value / total) * 100 : 0))
  const scaled = raw.map((value) => value * factor)
  const floored = scaled.map((value) => Math.floor(value + 1e-9))
  let remainder = 100 * factor - floored.reduce((sum, value) => sum + value, 0)
  const order = scaled
    .map((value, index) => ({ index, fraction: value - floored[index] }))
    .sort((a, b) => (b.fraction - a.fraction) || (a.index - b.index))
  const result = [...floored]
  for (let cursor = 0; remainder > 0 && cursor < order.length; cursor += 1) {
    result[order[cursor].index] += 1
    remainder -= 1
  }
  return result.map((value) => value / factor)
}

/**
 * Linear interpolation between two hex colors.
 * @param {number} t - position in 0..1.
 * @param {string} from - start hex color.
 * @param {string} to - end hex color.
 * @returns {string} interpolated hex color.
 */
export function mixColor(t, from = '#eef3f8', to = '#174a7a') {
  const clamped = Math.max(0, Math.min(1, Number.isFinite(t) ? t : 0))
  const parse = (hex) => [1, 3, 5].map((offset) => Number.parseInt(hex.slice(offset, offset + 2), 16))
  const [r1, g1, b1] = parse(from)
  const [r2, g2, b2] = parse(to)
  const channel = (a, b) => Math.round(a + (b - a) * clamped).toString(16).padStart(2, '0')
  return `#${channel(r1, r2)}${channel(g1, g2)}${channel(b1, b2)}`
}

/**
 * A short ASCII slug for the file name; CJK-only titles fall back.
 * @param {string} text - title or label.
 * @param {string} fallback - used when no ASCII remains.
 * @returns {string} slug of at most 32 characters.
 */
export function slugify(text, fallback = 'chart') {
  const slug = String(text ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32)
  return slug.length > 0 ? slug : fallback
}

/**
 * Local wall-clock stamp with milliseconds, so concurrent calls never collide.
 * @param {Date} [now] - injectable clock for tests.
 * @returns {string} `YYYYMMDD-HHmmssSSS`.
 */
export function timestampName(now = new Date()) {
  const pad = (value, size = 2) => String(value).padStart(size, '0')
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}`
    + `-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}${pad(now.getMilliseconds(), 3)}`
}

/**
 * Clamp an integer option into a range.
 * @param {unknown} value - candidate.
 * @param {number} min - inclusive minimum.
 * @param {number} max - inclusive maximum.
 * @param {number} fallback - used when the candidate is absent.
 * @param {string} field - field name for the error message.
 * @returns {number} validated integer.
 * @throws {Error} when the candidate is present and out of range.
 */
export function intOption(value, min, max, fallback) {
  if (value === undefined || value === null) return fallback
  if (typeof value !== 'number' || !Number.isFinite(value) || !Number.isInteger(value)) {
    throw new Error('必须是整数')
  }
  if (value < min || value > max) throw new Error(`必须在 ${min}–${max} 之间，收到 ${value}`)
  return value
}

/**
 * Clamp a number option into a range.
 * @param {unknown} value - candidate.
 * @param {number} min - inclusive minimum.
 * @param {number} max - inclusive maximum.
 * @param {number} fallback - used when the candidate is absent.
 * @param {string} field - field name for the error message.
 * @returns {number} validated number.
 * @throws {Error} when the candidate is present and out of range.
 */
export function numberOption(value, min, max, fallback) {
  if (value === undefined || value === null) return fallback
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error('必须是数字')
  if (value < min || value > max) throw new Error(`必须在 ${min}–${max} 之间，收到 ${value}`)
  return value
}
