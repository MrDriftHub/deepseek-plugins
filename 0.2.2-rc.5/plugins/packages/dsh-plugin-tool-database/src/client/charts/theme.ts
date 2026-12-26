/**
 * 客户端 ECharts 主题适配层。
 *
 * 职责：把「任意来源的 option」（服务端生成的、模型手写的、历史缓存的）统一
 * 收敛到 `chart-tokens.ts` 的视觉规范上 —— 字体、字号阶梯、行高、双主题色
 * 一次到位，并修复明暗切换后的反色错误。
 *
 * 覆盖策略：默认值（未设置 / 命中历史硬编码色）由令牌接管；用户显式指定的
 * 自定义颜色予以保留。
 * @module dsh-db/client/theme
 */

import {
  CHART_TYPE,
  FONT_SANS,
  estimateTextWidth,
  getChartColors,
  isLegacyPalette,
  preferToken,
  tooltipExtraCss,
} from '../../shared/chart-tokens.js'
import { sanitizeChartOption } from './chart-sanitize.js'
import { reserveBottomLegendSpace } from './chart-layout.js'

export function isDarkTheme(): boolean {
  if (typeof document === 'undefined') return true
  const html = document.documentElement
  const body = document.body
  if (
    body?.hasAttribute('data-ds-dark-theme') ||
    html.hasAttribute('data-ds-dark-theme') ||
    html.getAttribute('data-theme') === 'dark' ||
    body?.getAttribute('data-theme') === 'dark' ||
    html.getAttribute('data-color-scheme') === 'dark' ||
    body?.classList.contains('dark') ||
    html.classList.contains('dark')
  ) {
    return true
  }
  if (
    body?.getAttribute('data-theme') === 'light' ||
    html.getAttribute('data-theme') === 'light' ||
    html.getAttribute('data-color-scheme') === 'light'
  ) {
    return false
  }
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? true
}

type Dict = Record<string, unknown>

function asDict(value: unknown): Dict | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Dict) : null
}

/**
 * 合并文本样式：原值（保留用户的对齐、格式化等）→ 令牌排版（字号/字重/行高强制统一）
 * → 颜色按 preferToken 规则取令牌 → 字体强制统一。
 * 用单一对象字面量避免 `fontFamily` 重复键。
 */
function textStylePatch(defaults: Dict, raw: Dict, colorToken: string): Dict {
  return {
    ...raw,
    ...defaults,
    color: preferToken(raw.color, colorToken),
    fontFamily: FONT_SANS,
  }
}

function patchTitle(title: Dict, isDark: boolean): Dict {
  const colors = getChartColors(isDark)
  const rawTextStyle = asDict(title.textStyle) ?? {}
  const rawSubTextStyle = asDict(title.subtextStyle) ?? {}
  return {
    ...title,
    textStyle: textStylePatch(
      {
        fontSize: CHART_TYPE.title.size,
        fontWeight: CHART_TYPE.title.weight,
        lineHeight: CHART_TYPE.title.lineHeight,
      },
      rawTextStyle,
      colors.textPrimary,
    ),
    subtextStyle: textStylePatch(
      {
        fontSize: CHART_TYPE.subtitle.size,
        fontWeight: CHART_TYPE.subtitle.weight,
        lineHeight: CHART_TYPE.subtitle.lineHeight,
      },
      rawSubTextStyle,
      colors.textTertiary,
    ),
  }
}

function patchLegend(legend: Dict, isDark: boolean): Dict {
  const colors = getChartColors(isDark)
  const rawTextStyle = asDict(legend.textStyle) ?? {}
  return {
    ...legend,
    itemWidth: legend.itemWidth ?? 12,
    itemHeight: legend.itemHeight ?? 12,
    itemGap: legend.itemGap ?? 18,
    inactiveColor: colors.axisLine,
    textStyle: textStylePatch(
      {
        fontSize: CHART_TYPE.legend.size,
        fontWeight: CHART_TYPE.legend.weight,
        lineHeight: CHART_TYPE.legend.lineHeight,
      },
      rawTextStyle,
      colors.textTertiary,
    ),
  }
}

function patchTooltip(tooltip: Dict, isDark: boolean): Dict {
  const colors = getChartColors(isDark)
  const rawTextStyle = asDict(tooltip.textStyle) ?? {}
  // 输入里的 extraCssText 已在 sanitizeChartOption 中删除；这里只写主题层自己的样式。
  return {
    ...tooltip,
    renderMode: 'richText',
    backgroundColor: colors.tooltipBg,
    borderColor: colors.tooltipBorder,
    borderWidth: 1,
    padding: tooltip.padding ?? [10, 14],
    extraCssText: tooltipExtraCss(isDark),
    textStyle: textStylePatch(
      {
        fontSize: CHART_TYPE.tooltip.size,
        lineHeight: CHART_TYPE.tooltip.lineHeight,
      },
      rawTextStyle,
      colors.textPrimary,
    ),
  }
}

function patchAxis(axis: Dict, isDark: boolean): Dict {
  const colors = getChartColors(isDark)
  const rawLine = asDict(axis.axisLine) ?? {}
  const rawSplit = asDict(axis.splitLine) ?? {}
  const rawLabel = asDict(axis.axisLabel) ?? {}
  const rawName = asDict(axis.nameTextStyle) ?? {}
  const isValueAxis = axis.type === 'value'

  return {
    ...axis,
    axisLine: {
      ...rawLine,
      show: isValueAxis ? false : rawLine.show,
      lineStyle: {
        width: 1,
        ...(asDict(rawLine.lineStyle) ?? {}),
        // 轴线颜色必须跟随主题，覆盖旧版硬编码
        color: colors.axisLine,
      },
    },
    axisTick: { show: false, ...(asDict(axis.axisTick) ?? {}) },
    splitLine: {
      ...rawSplit,
      // 类目轴默认不画纵向网格线，避免柱状图被网格切碎；数值轴保留横向参考线
      show: rawSplit.show !== undefined ? rawSplit.show : isValueAxis,
      lineStyle: {
        type: 'dashed',
        width: 1,
        ...(asDict(rawSplit.lineStyle) ?? {}),
        color: colors.splitLine,
      },
    },
    axisLabel: {
      ...rawLabel,
      ...textStylePatch(
        {
          fontSize: CHART_TYPE.axisLabel.size,
          lineHeight: CHART_TYPE.axisLabel.lineHeight,
          margin: 10,
          hideOverlap: true,
        },
        rawLabel,
        colors.textTertiary,
      ),
    },
    nameTextStyle: textStylePatch(
      {
        fontSize: CHART_TYPE.axisName.size,
        fontWeight: CHART_TYPE.axisName.weight,
        lineHeight: CHART_TYPE.axisName.lineHeight,
      },
      rawName,
      colors.textTertiary,
    ),
  }
}

function patchSeries(series: Dict, isDark: boolean): Dict {
  const colors = getChartColors(isDark)
  const item = { ...series }
  const itemStyle = { ...(asDict(series.itemStyle) ?? {}) }
  const label = { ...(asDict(series.label) ?? {}) }

  if (item.type === 'pie') {
    // 切片描边 = 卡片底色，避免深色模式刺眼白边 / 浅色模式深色割裂
    const borderToken = preferToken(itemStyle.borderColor, colors.sliceBorder)
    itemStyle.borderColor = borderToken
    itemStyle.borderWidth = itemStyle.borderWidth ?? 2
    itemStyle.borderRadius = itemStyle.borderRadius ?? 6
    item.padAngle = item.padAngle ?? 2

    const labelStyle = textStylePatch(
      {
        fontSize: CHART_TYPE.dataLabel.size,
        lineHeight: CHART_TYPE.dataLabel.lineHeight,
      },
      label,
      colors.textSecondary,
    )
    item.label = labelStyle

    const labelLine = { ...(asDict(series.labelLine) ?? {}) }
    labelLine.lineStyle = {
      color: isDark ? 'rgba(255, 255, 255, 0.28)' : 'rgba(0, 0, 0, 0.22)',
      width: 1,
      ...(asDict(labelLine.lineStyle) ?? {}),
    }
    item.labelLine = labelLine

    const emphasis = { ...(asDict(series.emphasis) ?? {}) }
    const empLabel = { ...(asDict(emphasis.label) ?? {}) }
    emphasis.label = textStylePatch(
      {
        fontWeight: CHART_TYPE.dataLabelEmphasis.weight,
        fontSize: CHART_TYPE.dataLabelEmphasis.size,
        lineHeight: CHART_TYPE.dataLabelEmphasis.lineHeight,
      },
      empLabel,
      colors.textPrimary,
    )
    item.emphasis = emphasis
  } else if (item.type === 'bar') {
    itemStyle.borderRadius = itemStyle.borderRadius ?? [5, 5, 0, 0]
    item.barMaxWidth = item.barMaxWidth ?? 34
    item.barGap = item.barGap ?? '18%'
    item.emphasis = { focus: 'series', ...(asDict(series.emphasis) ?? {}) }
  } else if (item.type === 'line') {
    const lineStyle = { ...(asDict(series.lineStyle) ?? {}) }
    if (lineStyle.width === undefined) lineStyle.width = series.areaStyle ? 2 : 2.5
    item.lineStyle = lineStyle
    item.emphasis = { focus: 'series', ...(asDict(series.emphasis) ?? {}) }
  }

  if (label.show) {
    const patched = textStylePatch(
      item.type === 'pie'
        ? { fontSize: CHART_TYPE.dataLabel.size, lineHeight: CHART_TYPE.dataLabel.lineHeight }
        : {
            fontSize: CHART_TYPE.dataLabel.size,
            fontWeight: 500,
            lineHeight: CHART_TYPE.dataLabel.lineHeight,
          },
      label,
      colors.textSecondary,
    )
    // 0 值的数值标签贴在轴线上只是噪声，直接不画；用户自定义 formatter 时不接管
    if (item.type !== 'pie' && (patched.formatter === undefined || patched.formatter === '{c}')) {
      patched.formatter = (params: { value?: unknown }) => {
        const value = params?.value
        if (typeof value !== 'number' || !Number.isFinite(value) || value === 0) return ''
        return String(value)
      }
    }
    item.label = patched
  } else if (item.type !== 'pie') {
    item.label = label
  }

  item.itemStyle = itemStyle
  return item
}

/**
 * 去掉画布内标题，并把图例/绘图区上移，避免卡片头部已有标题时出现整块空白。
 *
 * 导出的独立图片仍应带标题，所以调用方要保留一份未裁剪的 option 给导出用。
 * @param option - 已完成主题增强的 option。
 * @param shift - 上移量；默认 30（标题 22 + 间距 8）。
 * @returns 去掉标题后的新 option。
 */
export function stripCanvasTitle(option: Record<string, unknown>, shift = 30): Record<string, unknown> {
  if (option.title === undefined) return option
  const next: Dict = { ...option }
  delete next.title

  const legend = asDict(next.legend)
  if (legend && typeof legend.top === 'number') {
    next.legend = { ...legend, top: Math.max(0, legend.top - shift) }
  }
  const grid = asDict(next.grid)
  if (grid && typeof grid.top === 'number') {
    // 有轴名时顶部要留出轴名的位置，否则「扣分」会被画布上边界削掉一半
    const floor = hasAxisName(next) ? AXIS_NAME_TOP : 16
    next.grid = { ...grid, top: Math.max(floor, grid.top - shift) }
  }
  return next
}

/**
 * 类目轴标签排布：一律水平，拥挤时奇偶错峰换行。
 *
 * ECharts 没有「错峰」能力，这里给 axisLabel 注入 formatter，把奇数位标签
 * 前面补一个换行，等效于把可用宽度翻倍；同时开启 containLabel，让第二行计入
 * 绘图区底部，否则会被裁掉。用户自己指定了 formatter / rotate 时不干预。
 * @param option - 已完成主题增强的 option（原地修改其 axisLabel 与 grid）。
 */
function applyCategoryLabelLayout(option: Dict): void {
  const axis = asDict(option.xAxis)
  if (!axis || axis.type !== 'category') return
  // 带缩放条时由 ECharts 自行抽稀刻度，强行全部显示会互相压字
  if (Array.isArray(option.dataZoom) && option.dataZoom.length > 0) return
  const data = Array.isArray(axis.data) ? axis.data : []
  if (data.length === 0) return

  const label = { ...(asDict(axis.axisLabel) ?? {}) }
  // 用户自定义文案格式时不接管；倾斜角一律归零（卡片里斜排既费空间又难读）
  if (label.formatter !== undefined) return

  const size = typeof label.fontSize === 'number' ? label.fontSize : CHART_TYPE.axisLabel.size
  const textWidth = data.reduce((sum, value) => sum + estimateTextWidth(String(value), size), 0)
  const total = textWidth + Math.max(0, data.length - 1) * 12

  const next: Dict = { ...label, interval: 0, rotate: 0 }
  // 单行放得下就单行，放不下再错峰
  if (total > STAGGER_WIDTH_BUDGET) {
    next.formatter = (value: unknown, index: number) =>
      (index % 2 === 1 ? `\n${String(value)}` : String(value))
    // 第二行由 containLabel 撑进 grid 底部；不要改 bottom 数字，否则重复增强会一直累加
    markGridsContainLabel(option)
  }

  axis.axisLabel = next
  option.xAxis = axis
}

/** 把单个 / 数组形态的 grid 统一标记为包含轴标签。 */
function markGridsContainLabel(option: Dict): void {
  if (Array.isArray(option.grid)) {
    option.grid = option.grid.map(item => {
      const grid = asDict(item)
      return grid ? { ...grid, containLabel: true } : item
    })
    return
  }
  const grid = asDict(option.grid)
  if (grid) option.grid = { ...grid, containLabel: true }
}

/** 坐标轴列表（兼容单个对象与数组两种写法）。 */
function axisList(value: unknown): Dict[] {
  if (Array.isArray(value)) {
    const axes: Dict[] = []
    for (const item of value) {
      const axis = asDict(item)
      if (axis) axes.push(axis)
    }
    return axes
  }
  const single = asDict(value)
  return single ? [single] : []
}

/** 某个坐标轴是否带轴名。 */
function hasAxisName(option: Dict): boolean {
  for (const key of ['yAxis', 'xAxis'] as const) {
    if (axisList(option[key]).some(axis => typeof axis.name === 'string' && axis.name.trim() !== '')) return true
  }
  return false
}

/** 画布内出现轴名时，grid.top 的最小值（轴名 18 + 间距 10 + 余量 14）。 */
const AXIS_NAME_TOP = 42

/**
 * 保证坐标轴名称完整可见。
 *
 * 「扣分」这类轴名默认画在 y 轴顶端外侧，`grid.top` 不够时会被画布上边界裁掉
 * ——截图里就只剩半个字。这里把轴名固定到顶端、左对齐，并把 `grid.top` 抬到
 * 能容下「轴名 + 间距 + 顶端刻度」的高度。
 * @param option - 已完成主题增强的 option。
 */
function ensureAxisNameVisible(option: Dict): void {
  let requiredTop = 0
  for (const key of ['yAxis', 'xAxis'] as const) {
    const raw = option[key]
    const isArray = Array.isArray(raw)
    for (const axis of axisList(raw)) {
      const name = typeof axis.name === 'string' ? axis.name.trim() : ''
      if (name === '') continue

      axis.name = name
      // 双 Y 轴等数组形态只保证顶部留白，不改各自的对齐方式
      if (!isArray) {
        const style = asDict(axis.nameTextStyle) ?? {}
        axis.nameLocation = 'end'
        axis.nameGap = 10
        axis.nameTextStyle = {
          ...style,
          align: key === 'yAxis' ? 'left' : 'center',
          verticalAlign: 'bottom',
          padding: [0, 0, 2, 0],
        }
      }
      // 轴名高度 ≈ 行高 18 + 轴名间距 10 + 呼吸空间
      requiredTop = Math.max(requiredTop, AXIS_NAME_TOP)
    }
  }

  if (requiredTop === 0) return
  const grid = asDict(option.grid)
  if (grid && typeof grid.top === 'number' && grid.top < requiredTop) {
    option.grid = { ...grid, top: requiredTop }
  }
}

/** 单行标签的宽度预算（px）；超出则错峰换行。 */
const STAGGER_WIDTH_BUDGET = 720

/**
 * 深度增强任意 ECharts option：统一字体、字号阶梯、行高、坐标轴与提示框配色，
 * 并让系列调色板跟随当前主题。
 */
export function enrichThemeOption(rawOption: Record<string, unknown>, isDark: boolean): Record<string, unknown> {
  const dict = asDict(rawOption)
  if (!dict) return rawOption

  // 所有渲染路径（聊天 echarts 代码块 / 工具卡片 / Turn 卡片 / 面板 DbChart）
  // 都从这里进入，XSS 清洗必须先于任何主题修补执行。
  sanitizeChartOption(dict)

  const colors = getChartColors(isDark)
  const option: Dict = { ...dict }

  option.backgroundColor = 'transparent'

  // 1. 全局默认字体与文字色
  const rawTextStyle = asDict(option.textStyle) ?? {}
  option.textStyle = textStylePatch(
    {
      fontSize: CHART_TYPE.tooltip.size,
      lineHeight: CHART_TYPE.tooltip.lineHeight,
    },
    rawTextStyle,
    colors.textPrimary,
  )

  // 2. 调色板：未指定或仍是历史默认值时切到当前主题
  if (isLegacyPalette(option.color)) {
    option.color = colors.palette
  }

  // 3. 标题
  if (option.title && typeof option.title === 'object') {
    if (Array.isArray(option.title)) {
      option.title = option.title.map(t => {
        const item = asDict(t)
        return item ? patchTitle(item, isDark) : t
      })
    } else {
      const item = asDict(option.title)
      if (item) option.title = patchTitle(item, isDark)
    }
  }

  // 4. 图例
  if (option.legend && typeof option.legend === 'object') {
    if (Array.isArray(option.legend)) {
      option.legend = option.legend.map(lg => {
        const item = asDict(lg)
        return item ? patchLegend(item, isDark) : lg
      })
    } else {
      const item = asDict(option.legend)
      if (item) option.legend = patchLegend(item, isDark)
    }
  }

  // 5. 提示框
  if (option.tooltip && typeof option.tooltip === 'object') {
    if (Array.isArray(option.tooltip)) {
      option.tooltip = option.tooltip.map(tp => {
        const item = asDict(tp)
        return item ? patchTooltip(item, isDark) : tp
      })
    } else {
      const item = asDict(option.tooltip)
      if (item) option.tooltip = patchTooltip(item, isDark)
    }
  }

  // 6. 坐标轴
  for (const key of ['xAxis', 'yAxis'] as const) {
    const axisValue = option[key]
    if (!axisValue || typeof axisValue !== 'object') continue
    if (Array.isArray(axisValue)) {
      option[key] = axisValue.map(ax => {
        const item = asDict(ax)
        return item ? patchAxis(item, isDark) : ax
      })
    } else {
      const item = asDict(axisValue)
      if (item) option[key] = patchAxis(item, isDark)
    }
  }

  // 7. 数据缩放条
  if (Array.isArray(option.dataZoom)) {
    option.dataZoom = option.dataZoom.map(dz => {
      const item = asDict(dz)
      if (!item) return dz
      if (item.type !== 'slider') return item
      const rawZoomText = asDict(item.textStyle) ?? {}
      return {
        ...item,
        borderColor: colors.border,
        backgroundColor: colors.dataZoomTrack,
        fillerColor: colors.dataZoomFiller,
        textStyle: textStylePatch({ fontSize: CHART_TYPE.dataZoom.size }, rawZoomText, colors.textTertiary),
      }
    })
  }

  // 8. 系列
  if (Array.isArray(option.series)) {
    option.series = option.series.map(s => {
      const item = asDict(s)
      return item ? patchSeries(item, isDark) : s
    })
  }

  // 9. 类目轴标签：不倾斜，拥挤时奇偶错峰换行；轴名不被裁切
  applyCategoryLabelLayout(option)
  ensureAxisNameVisible(option)

  // 10. 底部图例：ECharts 不会为图例让出 X 轴标签的位置，这里补足 grid.bottom
  reserveBottomLegendSpace(option)

  // 11. 动画：统一时长与缓动，避免各图观感不一致
  if (option.animation === undefined) option.animation = true
  if (option.animationDuration === undefined) option.animationDuration = 420
  if (option.animationEasing === undefined) option.animationEasing = 'cubicOut'

  return option
}
