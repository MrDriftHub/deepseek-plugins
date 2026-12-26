/**
 * 服务端图表 option 构建器（生成工具返回给前端的 ```echarts 代码块）。
 *
 * 所有字体、字号、行高、颜色均取自 `chart-tokens.ts`，不再出现字面量颜色，
 * 保证与客户端运行时主题增强（`client/charts/theme.ts`）输出同一套视觉语言。
 * @module dsh-db/chart
 */

import type { QueryResult } from '../query/execute.js'
import {
  CHART_TYPE,
  FONT_SANS,
  estimateTextWidth,
  getChartColors,
  seriesColor,
  shouldShowValueLabels,
  tooltipExtraCss,
  verticalFade,
} from '../../shared/chart-tokens.js'

export type ChartType = 'bar' | 'line' | 'area' | 'pie'

export interface BuildChartOptions {
  title: string
  chartType?: ChartType
  xColumn?: string
  yColumns?: string[]
  isDark?: boolean
  customOption?: Record<string, unknown>
}

export function parseNumber(val: string | null | undefined): number | null {
  if (val === null || val === undefined) return null
  let s = String(val).trim()
  if (!s) return null
  if (s.endsWith('%')) s = s.slice(0, -1).trim()
  s = s.replace(/,/g, '')
  const n = Number(s)
  return Number.isFinite(n) ? n : null
}

/**
 * 递归去掉函数 / undefined / NaN 等不能无损进 JSON 的值，保证工具管道能接受。
 */
export function sanitizeLosslessJson<T>(value: T): T {
  const seen = new WeakSet<object>()
  function clean(val: any): any {
    if (val === null || typeof val === 'boolean' || typeof val === 'string') return val
    if (typeof val === 'number') {
      if (!Number.isFinite(val) || Object.is(val, -0)) return null
      return val
    }
    if (typeof val !== 'object' || val === undefined) return undefined
    if (seen.has(val)) return undefined
    seen.add(val)
    if (Array.isArray(val)) {
      return val.map(item => clean(item) ?? null)
    }
    const out: Record<string, any> = {}
    for (const [k, v] of Object.entries(val)) {
      if (typeof v === 'function' || typeof v === 'symbol' || v === undefined) continue
      const cleaned = clean(v)
      if (cleaned !== undefined) {
        out[k] = cleaned
      }
    }
    return out
  }
  return clean(value) as T
}

/** 根据查询结果推断维度与指标，生成 ECharts option。 */
export function buildChartOptionFromQueryResult(
  result: Pick<QueryResult, 'columns' | 'rows'>,
  options: BuildChartOptions,
): { option: Record<string, unknown>; chartType: ChartType } {
  const chartType = options.chartType || 'bar'
  const title = options.title || '数据图表'
  const isDark = options.isDark !== false

  const colors = getChartColors(isDark)

  // 分析数值列与维度列
  const numericCols: string[] = []
  const categoricalCols: string[] = []

  result.columns.forEach((col, colIdx) => {
    let validNum = 0
    let totalNonEmpty = 0
    for (const row of result.rows) {
      const cell = row[colIdx]
      if (cell !== null && cell !== undefined && String(cell).trim() !== '') {
        totalNonEmpty++
        if (parseNumber(cell) !== null) validNum++
      }
    }
    if (totalNonEmpty > 0 && validNum / totalNonEmpty >= 0.7) {
      numericCols.push(col)
    } else {
      categoricalCols.push(col)
    }
  })

  // 确定 X 轴维度列
  let xCol = options.xColumn
  if (!xCol || !result.columns.includes(xCol)) {
    const preferred = categoricalCols.find(c =>
      /name|title|category|type|label|school|college|date|time|year|month|day|id/i.test(c),
    )
    xCol = preferred ?? categoricalCols[0] ?? result.columns[0] ?? 'category'
  }

  // 确定 Y 轴指标列
  let yCols = options.yColumns?.filter(c => result.columns.includes(c))
  if (!yCols || yCols.length === 0) {
    yCols = numericCols.filter(c => c !== xCol)
    if (yCols.length === 0 && result.columns.length > 1) {
      yCols = [result.columns.find(c => c !== xCol) ?? result.columns[1]!]
    }
  }

  const xIdx = result.columns.indexOf(xCol)
  const rawXData = result.rows.map((row, i) => (xIdx >= 0 && row[xIdx] !== null ? String(row[xIdx]) : `#${i + 1}`))

  const titleStyle = {
    fontFamily: FONT_SANS,
    color: colors.textPrimary,
    fontSize: CHART_TYPE.title.size,
    fontWeight: CHART_TYPE.title.weight,
    lineHeight: CHART_TYPE.title.lineHeight,
  }

  let generated: Record<string, unknown>

  if (chartType === 'pie') {
    const targetMetric = yCols[0] ?? result.columns[0] ?? ''
    const targetIdx = result.columns.indexOf(targetMetric)
    const pieData = result.rows.map((row, i) => ({
      name: rawXData[i] ?? `#${i + 1}`,
      value: targetIdx >= 0 ? (parseNumber(row[targetIdx]) ?? 0) : 0,
    }))

    generated = {
      title: {
        text: title,
        left: 'center',
        top: 10,
        textStyle: titleStyle,
      },
      backgroundColor: 'transparent',
      color: colors.palette,
      textStyle: { fontFamily: FONT_SANS, fontSize: CHART_TYPE.tooltip.size, color: colors.textPrimary },
      tooltip: {
        trigger: 'item',
        backgroundColor: colors.tooltipBg,
        borderColor: colors.tooltipBorder,
        borderWidth: 1,
        padding: [10, 14],
        extraCssText: tooltipExtraCss(isDark),
        textStyle: {
          fontFamily: FONT_SANS,
          color: colors.textPrimary,
          fontSize: CHART_TYPE.tooltip.size,
          lineHeight: CHART_TYPE.tooltip.lineHeight,
        },
        // 不写 HTML：tooltip 在渲染层被强制 richText，字符串 formatter 也会被
        // chart-sanitize 清掉，这里只保留无标签的默认提示。
        formatter: '{b}: {c} ({d}%)',
      },
      legend: {
        bottom: 10,
        left: 'center',
        type: 'scroll',
        itemWidth: 10,
        itemHeight: 10,
        itemGap: 14,
        textStyle: {
          fontFamily: FONT_SANS,
          color: colors.textTertiary,
          fontSize: CHART_TYPE.legend.size,
          lineHeight: CHART_TYPE.legend.lineHeight,
        },
        inactiveColor: colors.axisLine,
      },
      series: [
        {
          name: targetMetric,
          type: 'pie',
          radius: ['42%', '70%'],
          center: ['50%', '50%'],
          avoidLabelOverlap: true,
          padAngle: 2,
          itemStyle: {
            borderRadius: 6,
            borderColor: colors.sliceBorder,
            borderWidth: 2,
          },
          label: {
            show: true,
            fontFamily: FONT_SANS,
            color: colors.textSecondary,
            // 同时给出绝对值与占比，避免只看百分比猜不出规模
            formatter: '{b}: {c} ({d}%)',
            fontSize: CHART_TYPE.dataLabel.size,
            lineHeight: CHART_TYPE.dataLabel.lineHeight,
          },
          labelLine: {
            length: 10,
            length2: 12,
            lineStyle: { color: isDark ? 'rgba(255, 255, 255, 0.28)' : 'rgba(0, 0, 0, 0.22)', width: 1 },
          },
          emphasis: {
            scale: true,
            scaleSize: 8,
            itemStyle: { shadowBlur: 16, shadowColor: isDark ? 'rgba(0, 0, 0, 0.5)' : 'rgba(15, 23, 42, 0.18)' },
            label: {
              show: true,
              fontFamily: FONT_SANS,
              fontSize: CHART_TYPE.dataLabelEmphasis.size,
              fontWeight: CHART_TYPE.dataLabelEmphasis.weight,
              lineHeight: CHART_TYPE.dataLabelEmphasis.lineHeight,
              color: colors.textPrimary,
            },
          },
          data: pieData,
        },
      ],
    }
  } else {
    // 只在类目极多时才给缩放条：十几类直接全量展示更直观，也才能标出数值
    const needDataZoom = rawXData.length > 24
    const maxLabelWidth = rawXData.reduce(
      (max, label) => Math.max(max, estimateTextWidth(label, CHART_TYPE.axisLabel.size)),
      0,
    )
    const isLineLike = chartType === 'line' || chartType === 'area'
    // 长中文类目（如「保护 - 220kV及以上保护装置正确动作率」）竖排柱状图必然挤成一团，
    // 超过 8 个字就改用横向条形图：类目竖排在左侧，数值横向可比。
    const horizontal = chartType === 'bar' && !needDataZoom && maxLabelWidth > 96
    // 单系列不需要图例（tooltip 里已有系列名），省下的竖向空间留给绘图区
    const showLegend = yCols.length > 1
    // 密度可控时在图上直接标注数值
    const showValues = !needDataZoom && shouldShowValueLabels(rawXData.length, yCols.length, chartType)

    // 注意：sanitizeLosslessJson 会把「同一对象引用出现两次」当成循环引用丢掉，
    // 因此每个系列必须各自构造一份标签配置，不能共用同一个对象。
    const makeValueLabel = () => ({
      show: showValues,
      position: horizontal ? 'right' : 'top',
      distance: 6,
      formatter: '{c}',
      fontFamily: FONT_SANS,
      fontSize: CHART_TYPE.dataLabel.size,
      fontWeight: 500,
      lineHeight: CHART_TYPE.dataLabel.lineHeight,
      color: colors.textSecondary,
    })

    const series = yCols.map((colName, idx) => {
      const colIndex = result.columns.indexOf(colName)
      const data = result.rows.map(row => (colIndex >= 0 ? parseNumber(row[colIndex]) : null))
      const color = seriesColor(idx, isDark)

      const baseSeries: Record<string, unknown> = {
        name: colName,
        data,
        color,
        emphasis: { focus: 'series' },
      }

      if (chartType === 'line') {
        return {
          ...baseSeries,
          type: 'line',
          smooth: true,
          symbol: 'circle',
          symbolSize: 6,
          showSymbol: data.length <= 40,
          itemStyle: { color, borderWidth: 0 },
          lineStyle: { width: 2.5, cap: 'round' },
          label: makeValueLabel(),
        }
      }
      if (chartType === 'area') {
        return {
          ...baseSeries,
          type: 'line',
          smooth: true,
          symbol: 'circle',
          symbolSize: 5,
          showSymbol: data.length <= 40,
          itemStyle: { color, borderWidth: 0 },
          lineStyle: { width: 2, cap: 'round' },
          // 渐变填充：顶部 34% 不透明 → 底部 2%，避免整块纯色压过坐标轴
          areaStyle: { color: verticalFade(color, 0.34, 0.02), opacity: 1 },
          label: makeValueLabel(),
        }
      }
      // 默认柱状图
      return {
        ...baseSeries,
        type: 'bar',
        barMaxWidth: 34,
        barGap: '18%',
        barCategoryGap: '38%',
        label: makeValueLabel(),
        itemStyle: {
          borderRadius: [5, 5, 0, 0],
          color,
        },
      }
    })

    const categoryAxis = {
      type: 'category',
      data: rawXData,
      // 横向条形图从上往下排列，符合阅读顺序
      inverse: horizontal,
      axisLine: { lineStyle: { color: colors.axisLine, width: 1 } },
      axisTick: { show: false },
      axisLabel: {
        fontFamily: FONT_SANS,
        color: colors.textTertiary,
        fontSize: CHART_TYPE.axisLabel.size,
        lineHeight: CHART_TYPE.axisLabel.lineHeight,
        hideOverlap: true,
        margin: 10,
        ...(horizontal
          // 左侧类目列宽固定，超长才截断（tooltip 里仍有完整文本）
          ? { width: 240, overflow: 'truncate' }
          : { interval: needDataZoom ? 'auto' : 0 }),
      },
    }

    const valueAxis = {
      type: 'value',
      nameTextStyle: {
        fontFamily: FONT_SANS,
        color: colors.textTertiary,
        fontSize: CHART_TYPE.axisName.size,
        fontWeight: CHART_TYPE.axisName.weight,
      },
      axisLine: { show: false },
      axisTick: { show: false },
      axisLabel: {
        fontFamily: FONT_SANS,
        color: colors.textTertiary,
        fontSize: CHART_TYPE.axisLabel.size,
        lineHeight: CHART_TYPE.axisLabel.lineHeight,
        margin: 10,
      },
      splitLine: { lineStyle: { color: colors.splitLine, type: 'dashed', width: 1 } },
    }

    generated = {
      title: {
        text: title,
        left: 'center',
        top: 10,
        textStyle: titleStyle,
      },
      backgroundColor: 'transparent',
      color: colors.palette,
      textStyle: { fontFamily: FONT_SANS, fontSize: CHART_TYPE.tooltip.size, color: colors.textPrimary },
      tooltip: {
        trigger: 'axis',
        axisPointer: isLineLike
          ? { type: 'line', lineStyle: { color: colors.axisLine, width: 1, type: 'dashed' } }
          : { type: 'shadow', shadowStyle: { color: colors.emphasisOverlay } },
        backgroundColor: colors.tooltipBg,
        borderColor: colors.tooltipBorder,
        borderWidth: 1,
        padding: [10, 14],
        extraCssText: tooltipExtraCss(isDark),
        textStyle: {
          fontFamily: FONT_SANS,
          color: colors.textPrimary,
          fontSize: CHART_TYPE.tooltip.size,
          lineHeight: CHART_TYPE.tooltip.lineHeight,
        },
      },
      // 单系列没有图例，标题下直接进绘图区
      ...(showLegend
        ? {
            legend: {
              top: 38,
              left: 'center',
              type: 'scroll',
              itemWidth: 12,
              itemHeight: 12,
              itemGap: 18,
              textStyle: {
                fontFamily: FONT_SANS,
                color: colors.textTertiary,
                fontSize: CHART_TYPE.legend.size,
                lineHeight: CHART_TYPE.legend.lineHeight,
              },
              inactiveColor: colors.axisLine,
            },
          }
        : {}),
      grid: {
        left: 8,
        // 横向条形图右侧要留出数值标签的位置
        right: horizontal ? 56 : 16,
        // 标题 22 +（图例 18）+ 数值标签预留空间
        top: showLegend ? 78 : 56,
        bottom: needDataZoom ? 58 : horizontal ? 24 : 40,
        containLabel: true,
      },
      // 横向模式：类目在 y 轴、数值在 x 轴
      xAxis: horizontal ? valueAxis : categoryAxis,
      yAxis: horizontal ? categoryAxis : valueAxis,
      ...(needDataZoom
        ? {
            dataZoom: [
              { type: 'inside', start: 0, end: Math.min(100, Math.round((10 / rawXData.length) * 100)) },
              {
                type: 'slider',
                height: 18,
                bottom: 8,
                borderColor: colors.border,
                backgroundColor: colors.dataZoomTrack,
                fillerColor: colors.dataZoomFiller,
                handleStyle: { color: colors.palette[0], borderColor: colors.palette[0] },
                moveHandleStyle: { color: colors.palette[0] },
                textStyle: {
                  fontFamily: FONT_SANS,
                  color: colors.textTertiary,
                  fontSize: CHART_TYPE.dataZoom.size,
                },
              },
            ],
          }
        : {}),
      series,
    }
  }

  const rawOption = options.customOption && typeof options.customOption === 'object'
    ? { ...generated, ...options.customOption }
    : generated

  return { option: sanitizeLosslessJson(rawOption), chartType }
}
