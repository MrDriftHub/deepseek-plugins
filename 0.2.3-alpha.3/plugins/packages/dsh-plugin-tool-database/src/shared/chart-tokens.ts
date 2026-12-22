/**
 * 图表视觉令牌（Single source of truth）。
 *
 * 这里定义 dsh-db 所有 ECharts 图表共用的字体、字号阶梯、行高、双主题语义色与
 * 系列调色板。宿主侧 `chart.ts`（生成工具返回的 option）与客户端
 * `client/charts/theme.ts`（运行时主题增强）都必须从这里取值，禁止再写字面量颜色。
 *
 * 约束：
 * - 纯数据 / 纯函数，不触碰 DOM，可同时被打进 Node（lib/chart.js）与浏览器（lib/client.js）bundle。
 * - 所有文本色对各自背景的对比度 ≥ 4.5:1（WCAG AA 小字号要求）；
 *   所有系列色对各自背景的对比度 ≥ 3:1（非文本图形要求）。
 * @module dsh-db/chart-tokens
 */

/** 界面正文字体栈：与 DSH 宿主 UI 一致，保证中英文混排不跳字体。 */
export const FONT_SANS =
  '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Helvetica Neue", Helvetica, Arial, sans-serif'

/** 等宽字体栈：用于图表内的标识符、字段名等代码语义文本。 */
export const FONT_MONO =
  'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace'

export interface TypeStyle {
  /** 字号（px，canvas 逻辑像素） */
  size: number
  /** 字重 */
  weight: number
  /** 行高（px） */
  lineHeight: number
}

/**
 * 字号阶梯。承载信息的文字一律 ≥ 12px，11px 仅用于 dataZoom 刻度这类
 * 非关键辅助文本，避免高 DPI 屏下中文笔画糊化。
 */
export const CHART_TYPE = {
  /** 图表主标题 */
  title: { size: 15, weight: 600, lineHeight: 22 },
  /** 副标题 / 单位说明 */
  subtitle: { size: 12, weight: 400, lineHeight: 18 },
  /** 图例 */
  legend: { size: 12, weight: 400, lineHeight: 18 },
  /** 坐标轴刻度标签 */
  axisLabel: { size: 12, weight: 400, lineHeight: 18 },
  /** 坐标轴名称 */
  axisName: { size: 12, weight: 500, lineHeight: 18 },
  /** 提示框正文 */
  tooltip: { size: 12, weight: 400, lineHeight: 19 },
  /** 提示框内数值（强调） */
  tooltipValue: { size: 12, weight: 600, lineHeight: 19 },
  /** 数据标签 */
  dataLabel: { size: 12, weight: 400, lineHeight: 18 },
  /** 高亮态数据标签 */
  dataLabelEmphasis: { size: 13, weight: 600, lineHeight: 20 },
  /** 缩放条刻度（唯一允许 11px 的场景） */
  dataZoom: { size: 11, weight: 400, lineHeight: 16 },
} as const satisfies Record<string, TypeStyle>

export type ChartTypeToken = keyof typeof CHART_TYPE

/**
 * 系列调色板：8 色为一循环。
 *
 * 排序原则：相邻色相间隔 ≥ 60°，避免相邻系列混淆；同色系（青/蓝、橙/琥珀）
 * 被拆到不相邻的位置。暗色用 400 档、亮色用 600/700 档，保证在各自背景上
 * 对比度 ≥ 3:1。
 */
export const CHART_PALETTE = {
  dark: [
    '#60a5fa', // 蓝 blue-400
    '#34d399', // 绿 emerald-400
    '#fbbf24', // 琥珀 amber-400
    '#f472b6', // 粉 pink-400
    '#a78bfa', // 紫 violet-400
    '#22d3ee', // 青 cyan-400
    '#fb923c', // 橙 orange-400
    '#2dd4bf', // 碧 teal-400
  ],
  light: [
    '#2563eb', // 蓝 blue-600
    '#059669', // 绿 emerald-600
    '#b45309', // 琥珀 amber-700
    '#db2777', // 粉 pink-600
    '#7c3aed', // 紫 violet-600
    '#0891b2', // 青 cyan-600
    '#c2410c', // 橙 orange-700
    '#0f766e', // 碧 teal-700
  ],
}

/** 图表绘制区底色（用于导出 PNG 与饼图切片描边），与卡片背景一致。 */
export const CHART_SURFACE = {
  dark: '#18181b',
  light: '#ffffff',
}

export interface ChartColors {
  /** 一级文字：标题、数值、高亮标签 */
  textPrimary: string
  /** 二级文字：数据标签、饼图标签 */
  textSecondary: string
  /** 三级文字：轴标签、图例、副标题 */
  textTertiary: string
  /** 轴线 */
  axisLine: string
  /** 网格分割线 */
  splitLine: string
  /** 面板描边 / dataZoom 边框 */
  border: string
  /** 饼图切片描边（= 卡片底色） */
  sliceBorder: string
  /** 提示框背景 */
  tooltipBg: string
  /** 提示框描边 */
  tooltipBorder: string
  /** 提示框阴影 */
  tooltipShadow: string
  /** 系列高亮时的淡化叠层 */
  emphasisOverlay: string
  /** 缩放条轨道 */
  dataZoomTrack: string
  /** 缩放条选中段 */
  dataZoomFiller: string
  /** 系列调色板 */
  palette: string[]
  /** 画布底色（导出用） */
  surface: string
}

const DARK_COLORS: ChartColors = {
  textPrimary: '#f4f4f5', // on #18181b ≈ 16.0:1
  textSecondary: '#d4d4d8', // ≈ 12.4:1
  textTertiary: '#a1a1aa', // ≈ 7.0:1
  axisLine: 'rgba(255, 255, 255, 0.18)',
  splitLine: 'rgba(255, 255, 255, 0.07)',
  border: 'rgba(255, 255, 255, 0.10)',
  sliceBorder: CHART_SURFACE.dark,
  tooltipBg: 'rgba(24, 24, 27, 0.94)',
  tooltipBorder: 'rgba(255, 255, 255, 0.16)',
  tooltipShadow: '0 8px 24px rgba(0, 0, 0, 0.45)',
  emphasisOverlay: 'rgba(255, 255, 255, 0.06)',
  dataZoomTrack: 'rgba(255, 255, 255, 0.04)',
  dataZoomFiller: 'rgba(96, 165, 250, 0.22)',
  palette: CHART_PALETTE.dark,
  surface: CHART_SURFACE.dark,
}

const LIGHT_COLORS: ChartColors = {
  textPrimary: '#18181b', // on #ffffff ≈ 17.6:1
  textSecondary: '#3f3f46', // ≈ 10.6:1
  textTertiary: '#52525b', // ≈ 7.4:1
  axisLine: 'rgba(0, 0, 0, 0.18)',
  splitLine: 'rgba(0, 0, 0, 0.07)',
  border: 'rgba(0, 0, 0, 0.10)',
  sliceBorder: CHART_SURFACE.light,
  tooltipBg: 'rgba(255, 255, 255, 0.97)',
  tooltipBorder: 'rgba(0, 0, 0, 0.10)',
  tooltipShadow: '0 6px 20px rgba(15, 23, 42, 0.12)',
  emphasisOverlay: 'rgba(0, 0, 0, 0.04)',
  dataZoomTrack: 'rgba(0, 0, 0, 0.03)',
  dataZoomFiller: 'rgba(37, 99, 235, 0.16)',
  palette: CHART_PALETTE.light,
  surface: CHART_SURFACE.light,
}

/** 取得某一主题下的全部语义色。 */
export function getChartColors(isDark: boolean): ChartColors {
  return isDark ? DARK_COLORS : LIGHT_COLORS
}

/** 按系列序号取色（环形循环）。 */
export function seriesColor(index: number, isDark: boolean): string {
  const palette = isDark ? CHART_PALETTE.dark : CHART_PALETTE.light
  return palette[index % palette.length] ?? palette[0]!
}

/** 把 `#rrggbb` / `#rgb` 转成 rgba 字符串，用于渐变与半透明填充。 */
export function withAlpha(hex: string, alpha: number): string {
  const raw = hex.replace('#', '')
  const full = raw.length === 3 ? raw.split('').map(c => c + c).join('') : raw
  const int = Number.parseInt(full, 16)
  if (!Number.isFinite(int) || full.length !== 6) return hex
  const r = (int >> 16) & 255
  const g = (int >> 8) & 255
  const b = int & 255
  return `rgba(${r}, ${g}, ${b}, ${alpha})`
}

/**
 * 竖向线性渐变（ECharts 支持纯对象写法，可安全序列化为 JSON）。
 * 用于面积图填充：顶部浓、底部透明，避免大面积纯色压过坐标轴。
 */
export function verticalFade(
  color: string,
  from = 0.34,
  to = 0.02,
): { type: 'linear'; x: number; y: number; x2: number; y2: number; colorStops: { offset: number; color: string }[] } {
  return {
    type: 'linear',
    x: 0,
    y: 0,
    x2: 0,
    y2: 1,
    colorStops: [
      { offset: 0, color: withAlpha(color, from) },
      { offset: 1, color: withAlpha(color, to) },
    ],
  }
}

/**
 * 历史遗留色值集合（旧版 chart.ts / DbChart.tsx / theme.ts 里散落的硬编码颜色）。
 * 客户端做主题增强时，若发现 option 里是这些值，视为「默认值」直接替换为当前主题令牌；
 * 若用户显式传了别的颜色，则保留以尊重自定义。
 */
export const LEGACY_PALETTES: string[][] = [
  // 旧 chart.ts dark
  ['#4d6bfe', '#22c55e', '#f59e0b', '#ec4899', '#8b5cf6', '#06b6d4', '#f97316', '#14b8a6', '#6366f1', '#e11d48'],
  // 旧 chart.ts light
  ['#3b82f6', '#16a34a', '#d97706', '#db2777', '#7c3aed', '#0891b2', '#ea580c', '#0d9488', '#4f46e5', '#be123c'],
  // 旧 theme.ts dark
  ['#38bdf8', '#34d399', '#fbbf24', '#f472b6', '#a78bfa', '#2dd4bf', '#fb923c', '#818cf8', '#e879f9', '#4ade80'],
  // 旧 theme.ts light
  ['#0284c7', '#059669', '#d97706', '#db2777', '#7c3aed', '#0d9488', '#ea580c', '#4f46e5', '#c026d3', '#16a34a'],
  // 旧 DbChart.tsx（固定暗色）
  ['#3b82f6', '#10b981', '#f59e0b', '#8b5cf6', '#ec4899', '#06b6d4', '#6366f1', '#14b8a6', '#f97316', '#a855f7'],
]

/** 旧版用于文字/结构的硬编码色值，命中即视为默认值。 */
export const LEGACY_TEXT_COLORS = new Set<string>([
  '#f4f4f5',
  '#a1a1aa',
  '#d4d4d8',
  '#cbd5e1',
  '#94a3b8',
  '#64748b',
  '#71717a',
  '#18181b',
  '#27272a',
  '#3f3f46',
  '#e2e8f0',
  '#cbd5e1',
  '#f1f5f9',
  '#ffffff',
  '#fff',
])

/** 判断一个调色板数组是否属于历史默认值。 */
export function isLegacyPalette(value: unknown): boolean {
  if (!Array.isArray(value) || value.length === 0) return true
  const normalized = value.map(v => String(v).toLowerCase())
  return LEGACY_PALETTES.some(legacy =>
    legacy.length === normalized.length && legacy.every((c, i) => c === normalized[i]),
  )
}

/**
 * 是否在图上直接标注数值。
 *
 * 数值标签让读者不必对着坐标轴估算，但类目太多或系列太多时会互相压字，
 * 因此按「类目数 × 系列数」做密度约束：柱状图 ≤16 类 ≤3 系列，
 * 折线/面积 ≤12 点 ≤2 系列（线图标签比柱图更挤）。
 */
export function shouldShowValueLabels(
  categoryCount: number,
  seriesCount: number,
  chartType: 'bar' | 'line' | 'area' | 'pie',
): boolean {
  if (chartType === 'pie') return true
  if (categoryCount === 0 || seriesCount === 0) return false
  // 柱状图类目放宽到 24（此时已不启用缩放条，数值标签仍排得下）
  if (categoryCount * seriesCount > 48) return false
  return chartType === 'bar' ? categoryCount <= 24 : categoryCount <= 12
}

/** 数值标签的文本格式：整数加千分位，小数按量级保留 0–2 位。 */
export function formatNumericLabel(value: number): string {
  if (!Number.isFinite(value)) return ''
  const abs = Math.abs(value)
  const decimals = abs >= 100 ? 0 : abs >= 1 ? 1 : 2
  const rounded = Number(value.toFixed(decimals))
  const [intPart = '', decPart] = String(rounded).split('.')
  const grouped = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ',')
  return decPart ? `${grouped}.${decPart}` : grouped
}

/** 估算文本显示宽度（px）：CJK 按 1em，ASCII 按 0.55em。 */
export function estimateTextWidth(text: string, fontSize: number): number {
  let units = 0
  for (const ch of text) {
    units += /[\u2E80-\u9FFF\u3000-\u303F\uFF00-\uFFEF]/.test(ch) ? 1 : 0.55
  }
  return units * fontSize
}

/**
 * 类目轴刻度是否需要倾斜。
 *
 * 旧逻辑用「类目数 > 6」直接倾斜，导致 8 个只有三四个字的短标签也被斜排，
 * 可读性反而下降。这里按「最长标签估算宽度 vs 单槽可用宽度」判断，
 * 只有确实放不下时才倾斜 25°。
 */
export function needsRotate(labels: string[], plotWidth = 600, fontSize = CHART_TYPE.axisLabel.size): boolean {
  if (labels.length === 0) return false
  const longest = labels.reduce((max, label) => Math.max(max, estimateTextWidth(label, fontSize)), 0)
  const slot = plotWidth / labels.length
  return longest * 1.15 > slot
}


/**
 * 默认值让位规则：未设置或命中历史默认值时用当前主题令牌，否则保留用户显式颜色。
 */
export function preferToken(incoming: unknown, token: string): string {
  if (typeof incoming !== 'string' || incoming.trim() === '') return token
  const normalized = incoming.trim().toLowerCase()
  if (LEGACY_TEXT_COLORS.has(normalized)) return token
  if (/^rgba?\(\s*255\s*,\s*255\s*,\s*255/i.test(incoming)) return token
  return incoming
}

/** tooltip 的附加 CSS（圆角、玻璃拟态、阴影），随主题切换。 */
export function tooltipExtraCss(isDark: boolean): string {
  const colors = getChartColors(isDark)
  return [
    'border-radius:10px',
    'backdrop-filter:blur(10px)',
    '-webkit-backdrop-filter:blur(10px)',
    `box-shadow:${colors.tooltipShadow}`,
    'font-variant-numeric:tabular-nums',
    'line-height:1.6',
  ].join(';')
}

/** 匹配上一版由 `tooltipExtraCss` 写入的样式段，用于重复增强时先剥离再重建。 */
export const TOOLTIP_CSS_PATTERN =
  /border-radius:10px;backdrop-filter:[^;]*;-webkit-backdrop-filter:[^;]*;box-shadow:[^;]*;font-variant-numeric:tabular-nums;line-height:1\.6;?/g

/** 去掉历史增强写入的 tooltip CSS，避免流式重绘时不断叠加。 */
export function stripTooltipCss(css: string): string {
  return css.replace(TOOLTIP_CSS_PATTERN, '').replace(/^;+|;+$/g, '').replace(/;{2,}/g, ';')
}

