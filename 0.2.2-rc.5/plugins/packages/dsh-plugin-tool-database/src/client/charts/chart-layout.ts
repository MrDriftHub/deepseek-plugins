/**
 * 图例与绘图区的空间分配（纯函数）。
 *
 * ECharts 不会为图例预留绘图区空间：`legend.bottom = 0` 时图例直接画在
 * X 轴类目标签那一行（典型症状是「通信 / 水调」被图例色块压住）。主题层拿到
 * option 后先在这里把底部图例需要的高度写回 `grid.bottom`，并开启
 * `containLabel`，让轴标签始终排在图例上方。
 *
 * 只处理锚定在画布底部的图例；顶部图例的 `top` / `grid.top` 由生成器负责，
 * 这里不搬动，避免影响已有版式。
 *
 * @module dsh-db/chart-layout
 */

import { CHART_TYPE, estimateTextWidth } from '../../shared/chart-tokens.js'

type Dict = Record<string, unknown>

/** 图例与轴标签 / 缩放条之间的最小间距（px）。 */
export const LEGEND_GAP = 10

/** 画布尺寸未知时，用于换算百分比锚点与估算图例换行的标称尺寸。 */
export const DEFAULT_CANVAS = { width: 720, height: 320 } as const

/** 图例色块与文字之间的默认间距（ECharts 默认 5px）。 */
const LEGEND_TEXT_GAP = 5

function asDict(value: unknown): Dict | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Dict) : null
}

function asNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

/**
 * 把 ECharts 的尺寸值换算成像素。
 *
 * 支持数字、`'12%'` 与数字字符串；`'top'` / `'bottom'` / `'auto'` 等方位词
 * 返回 null（不知道容器尺寸时无法换算）。
 */
export function sizeToPx(value: unknown, total: number): number | null {
  const direct = asNumber(value)
  if (direct !== null) return direct
  if (typeof value !== 'string') return null
  const text = value.trim()
  const percent = /^(-?\d+(?:\.\d+)?)%$/.exec(text)
  if (percent) return (Number(percent[1]) / 100) * total
  if (text === '') return null
  const numeric = Number(text)
  return Number.isFinite(numeric) ? numeric : null
}

/**
 * 图例是否锚定在画布底部。
 *
 * 只认 `bottom` 与接近底部的百分比 `top`：数字 `top` 可能是「距顶部 260px」
 * 这类顶部锚点，不能在缺少容器高度时武断归为底部。
 */
export function isBottomAnchoredLegend(legend: Dict): boolean {
  if (legend.bottom !== undefined && legend.bottom !== null && legend.bottom !== 'auto') return true
  if (typeof legend.top !== 'string') return false
  const top = legend.top.trim()
  if (top === 'bottom') return true
  const percent = /^(\d+(?:\.\d+)?)%$/.exec(top)
  return percent !== null && Number(percent[1]) >= 75
}

/** 从 series 里取图例兜底名称（图例未显式声明 data 时使用）。 */
function seriesNames(option: Dict): string[] {
  const raw = option.series === undefined
    ? []
    : Array.isArray(option.series)
      ? option.series
      : [option.series]
  const names: string[] = []
  for (const item of raw) {
    const series = asDict(item)
    if (typeof series?.name === 'string' && series.name.trim() !== '') names.push(series.name)
  }
  return names
}

/** 图例条目名：优先 `legend.data`，否则回退到 series.name。 */
function legendNames(legend: Dict, fallback: readonly string[]): string[] {
  const raw = Array.isArray(legend.data) ? legend.data : []
  const names: string[] = []
  for (const item of raw) {
    if (typeof item === 'string' && item !== '') {
      names.push(item)
      continue
    }
    const entry = asDict(item)
    if (typeof entry?.name === 'string' && entry.name !== '') names.push(entry.name)
  }
  return names.length > 0 ? names : [...fallback]
}

/**
 * 估算图例占用高度。
 *
 * 横向图例按标称画布宽度估算换行行数（未开启 `type: 'scroll'` 时 ECharts
 * 会把放不下的条目折到下一行）；纵向图例按条目数累加。
 */
export function estimateLegendHeight(
  legend: Dict,
  names: readonly string[],
  canvasWidth: number = DEFAULT_CANVAS.width,
): number {
  const textStyle = asDict(legend.textStyle) ?? {}
  const lineHeight = asNumber(textStyle.lineHeight) ?? CHART_TYPE.legend.lineHeight
  const itemHeight = asNumber(legend.itemHeight) ?? 12
  const rowHeight = Math.max(lineHeight, itemHeight)
  const itemGap = asNumber(legend.itemGap) ?? 18

  if (legend.orient === 'vertical') {
    const count = Math.max(1, names.length)
    return count * rowHeight + Math.max(0, count - 1) * itemGap
  }
  if (legend.type === 'scroll') return rowHeight
  if (names.length === 0) return rowHeight

  const fontSize = asNumber(textStyle.fontSize) ?? CHART_TYPE.legend.size
  const itemWidth = asNumber(legend.itemWidth) ?? 12
  let total = 0
  names.forEach((name, index) => {
    total += itemWidth + LEGEND_TEXT_GAP + estimateTextWidth(name, fontSize)
    if (index < names.length - 1) total += itemGap
  })
  const rows = Math.max(1, Math.ceil(total / Math.max(160, canvasWidth)))
  return rows * rowHeight
}

/**
 * 底部缩放条占据的高度（含其 bottom 偏移）。
 *
 * 只统计位于底部的 slider：显式给了 `top` 而没有 `bottom` 的缩放条视为
 * 顶部/自定义位置，不参与底部叠加。
 */
function bottomSliderTop(option: Dict, canvasHeight: number): number {
  const raw = option.dataZoom === undefined
    ? []
    : Array.isArray(option.dataZoom)
      ? option.dataZoom
      : [option.dataZoom]
  let top = 0
  for (const item of raw) {
    const zoom = asDict(item)
    if (!zoom) continue
    if (zoom.type !== undefined && zoom.type !== 'slider') continue
    if (zoom.top !== undefined && zoom.bottom === undefined) continue
    const bottom = sizeToPx(zoom.bottom, canvasHeight) ?? 0
    const height = asNumber(zoom.height) ?? 18
    top = Math.max(top, bottom + height)
  }
  return top
}

/** 取出 option 里的 grid（单个或数组）；没有时创建一个，便于写回底部留白。 */
function gridsOf(option: Dict): Dict[] {
  if (Array.isArray(option.grid)) {
    const grids: Dict[] = []
    // 复制一份再改，避免把调用方传入的原始 option 改脏（导出还要用它）
    option.grid = option.grid.map(item => {
      const grid = asDict(item)
      if (!grid) return item
      const copy = { ...grid }
      grids.push(copy)
      return copy
    })
    return grids
  }
  const single = asDict(option.grid)
  if (single) {
    const copy = { ...single }
    option.grid = copy
    return [copy]
  }
  const created: Dict = {}
  option.grid = created
  return [created]
}

function hasCartesianAxis(option: Dict): boolean {
  return option.xAxis !== undefined || option.yAxis !== undefined
}

/**
 * 给锚定在底部的图例预留空间。
 *
 * 写入两处，缺一不可：
 * 1. `legend.bottom`：底部缩放条存在时，把图例抬到缩放条上方；
 * 2. `grid.bottom`：至少为「图例高度 + 图例偏移 + 间距」，并把
 *    `containLabel` 置为 true —— 这样 `grid.bottom` 表示轴标签底边到画布
 *    底边的距离，轴标签一定落在图例上方。
 *
 * 只在 `grid.bottom` 不足时改写，且用绝对下限而不是累加，保证重复增强
 * （主题切换 / 流式重绘）不会让绘图区越来越小。
 *
 * @param option - 已完成基础主题增强的 ECharts option（原地修改）。
 * @param canvasHeight - 画布高度，用于换算百分比锚点。
 * @param canvasWidth - 画布宽度，用于估算图例换行。
 * @returns 是否处理了底部图例。
 */
export function reserveBottomLegendSpace(
  option: Dict,
  canvasHeight: number = DEFAULT_CANVAS.height,
  canvasWidth: number = DEFAULT_CANVAS.width,
): boolean {
  if (!hasCartesianAxis(option)) return false

  const rawLegends = option.legend === undefined
    ? []
    : Array.isArray(option.legend)
      ? option.legend
      : [option.legend]
  const bottomLegends: Dict[] = []
  for (const raw of rawLegends) {
    const legend = asDict(raw)
    if (!legend || legend.show === false) continue
    if (isBottomAnchoredLegend(legend)) bottomLegends.push(legend)
  }
  if (bottomLegends.length === 0) return false

  const fallbackNames = seriesNames(option)
  const sliderTop = bottomSliderTop(option, canvasHeight)
  let requiredBottom = 0

  for (const legend of bottomLegends) {
    const names = legendNames(legend, fallbackNames)
    const offset = Math.max(
      sizeToPx(legend.bottom, canvasHeight) ?? 0,
      sliderTop > 0 ? sliderTop + LEGEND_GAP : 0,
    )
    legend.bottom = offset
    // ECharts 同时存在 top / bottom 时以 top 为准：底部图例只保留一个锚点
    if (legend.top !== undefined) delete legend.top
    requiredBottom = Math.max(
      requiredBottom,
      offset + estimateLegendHeight(legend, names, canvasWidth) + LEGEND_GAP,
    )
  }

  for (const grid of gridsOf(option)) {
    const current = sizeToPx(grid.bottom, canvasHeight)
    if (current === null || current < requiredBottom) grid.bottom = requiredBottom
    // 轴标签必须包含在 grid 内；否则 containLabel=false 时标签仍会落进图例区
    grid.containLabel = true
  }
  return true
}
