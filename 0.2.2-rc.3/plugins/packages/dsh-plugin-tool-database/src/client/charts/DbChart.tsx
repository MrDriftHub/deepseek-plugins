import { useEffect, useId, useMemo, useRef, useState } from 'react'
import * as echarts from 'echarts/core'
import { BarChart, LineChart, PieChart } from 'echarts/charts'
import {
  DataZoomComponent,
  GridComponent,
  LegendComponent,
  TitleComponent,
  ToolboxComponent,
  TooltipComponent,
} from 'echarts/components'
import { CanvasRenderer } from 'echarts/renderers'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives'
import { CHART_PALETTE, CHART_SURFACE, estimateTextWidth, seriesColor } from '../../shared/chart-tokens.js'
import { enrichThemeOption } from './theme.js'
import { useThemeMode } from './useThemeMode.js'
import { Select } from '../components/Select.js'
import type { QueryResult } from '../api.js'

echarts.use([
  BarChart,
  LineChart,
  PieChart,
  TitleComponent,
  TooltipComponent,
  GridComponent,
  LegendComponent,
  DataZoomComponent,
  ToolboxComponent,
  CanvasRenderer,
])

export type ChartType = 'bar' | 'line' | 'area' | 'pie'
export type SortOrder = 'none' | 'desc' | 'asc'

export interface DbChartProps {
  result: QueryResult
  title?: string
}

function parseNumber(val: string | null | undefined): number | null {
  if (val === null || val === undefined) return null
  let s = String(val).trim()
  if (!s) return null
  if (s.endsWith('%')) {
    s = s.slice(0, -1).trim()
  }
  s = s.replace(/,/g, '')
  const n = Number(s)
  return Number.isFinite(n) ? n : null
}

export function DbChart({ result, title }: DbChartProps) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const chartInstance = useRef<echarts.ECharts | null>(null)
  const isDark = useThemeMode()
  const metricId = useId()

  const { numericCols, categoricalCols } = useMemo(() => {
    const numeric: string[] = []
    const categorical: string[] = []

    result.columns.forEach((col, colIdx) => {
      let validNumCount = 0
      let totalNonEmpty = 0

      for (const row of result.rows) {
        const cell = row[colIdx]
        if (cell !== null && cell !== undefined && String(cell).trim() !== '') {
          totalNonEmpty++
          if (parseNumber(cell) !== null) validNumCount++
        }
      }

      if (totalNonEmpty > 0 && validNumCount / totalNonEmpty >= 0.7) {
        numeric.push(col)
      } else {
        categorical.push(col)
      }
    })

    return { numericCols: numeric, categoricalCols: categorical }
  }, [result])

  const defaultDimension = useMemo(() => {
    if (categoricalCols.length === 0) return result.columns[0] ?? ''
    const preferred = categoricalCols.find(c =>
      /name|title|category|type|label|school|college|date|time|year|month|day|id/i.test(c),
    )
    return preferred ?? categoricalCols[0] ?? ''
  }, [categoricalCols, result.columns])

  const [chartType, setChartType] = useState<ChartType>('bar')
  const [dimensionCol, setDimensionCol] = useState<string>(defaultDimension)
  const [selectedMetrics, setSelectedMetrics] = useState<string[]>(() =>
    numericCols.slice(0, 3),
  )
  const [sortOrder, setSortOrder] = useState<SortOrder>('none')
  const [showValues, setShowValues] = useState(true)

  useEffect(() => {
    setDimensionCol(defaultDimension)
    setSelectedMetrics(numericCols.slice(0, 3))
  }, [defaultDimension, numericCols])

  const hasNumeric = numericCols.length > 0
  const hasData = result.rows.length > 0

  const chartData = useMemo(() => {
    if (!hasNumeric || !hasData || !dimensionCol || selectedMetrics.length === 0) {
      return { categories: [], seriesData: [] }
    }

    const dimIdx = result.columns.indexOf(dimensionCol)
    const metricIndices = selectedMetrics.map(m => ({ name: m, idx: result.columns.indexOf(m) }))

    interface RowItem {
      category: string
      values: Record<string, number | null>
      primaryVal: number
    }

    const items: RowItem[] = result.rows.map((row, i) => {
      const cat = dimIdx >= 0 && row[dimIdx] !== null ? String(row[dimIdx]) : `#${i + 1}`
      const vals: Record<string, number | null> = {}
      let primary = 0
      metricIndices.forEach(({ name, idx }, mIndex) => {
        const val = idx >= 0 ? parseNumber(row[idx]) : null
        vals[name] = val
        if (mIndex === 0 && val !== null) primary = val
      })
      return { category: cat, values: vals, primaryVal: primary }
    })

    if (sortOrder === 'desc') {
      items.sort((a, b) => b.primaryVal - a.primaryVal)
    } else if (sortOrder === 'asc') {
      items.sort((a, b) => a.primaryVal - b.primaryVal)
    }

    const categories = items.map(it => it.category)
    const seriesData = metricIndices.map(({ name }) => ({
      name,
      data: items.map(it => it.values[name] ?? null),
    }))

    return { categories, seriesData }
  }, [result, hasNumeric, hasData, dimensionCol, selectedMetrics, sortOrder])

  useEffect(() => {
    if (!containerRef.current || !hasNumeric || !hasData) return

    if (!chartInstance.current) {
      chartInstance.current = echarts.init(containerRef.current, undefined, {
        renderer: 'canvas',
      })
    }
    const chart = chartInstance.current

    const isPie = chartType === 'pie'
    const categories = chartData.categories
    const needDataZoom = !isPie && categories.length > 24
    // 长中文类目改用横向条形图，竖排必然挤成一团（与服务端构建器同一规则）
    const maxLabelWidth = categories.reduce(
      (max, label) => Math.max(max, estimateTextWidth(label, 12)),
      0,
    )
    const horizontal = chartType === 'bar' && !needDataZoom && maxLabelWidth > 96

    let baseOption: Record<string, unknown> = {}

    if (isPie) {
      const activeMetric = selectedMetrics[0] ?? numericCols[0] ?? ''
      const metricIndex = chartData.seriesData.findIndex(s => s.name === activeMetric)
      const dataArr = categories.map((name, i) => ({
        name,
        value: metricIndex >= 0 ? (chartData.seriesData[metricIndex]?.data[i] ?? 0) : 0,
      }))

      baseOption = {
        color: isDark ? CHART_PALETTE.dark : CHART_PALETTE.light,
        tooltip: {
          trigger: 'item',
          formatter: '{b}: {c} ({d}%)',
        },
        legend: {
          orient: 'horizontal',
          bottom: 10,
          type: 'scroll',
        },
        series: [
          {
            name: activeMetric,
            type: 'pie',
            radius: ['42%', '70%'],
            center: ['50%', '50%'],
            avoidLabelOverlap: true,
            // 饼图标签始终显示（名称 + 占比），开启「数值」时再带上绝对值
            label: { show: true, formatter: showValues ? '{b}: {c} ({d}%)' : '{b}: {d}%' },
            data: dataArr,
          },
        ],
      }
    } else {
      // 密度过大时自动收起数值标签，避免压字
      const labelsFit = showValues && !needDataZoom && categories.length <= 16 && chartData.seriesData.length <= 3
      const valueLabel = {
        show: labelsFit,
        position: horizontal ? 'right' : 'top',
        distance: 6,
        formatter: '{c}',
      }

      const seriesList = chartData.seriesData.map((s, idx) => {
        const base = {
          name: s.name,
          data: s.data,
          color: seriesColor(idx, isDark),
        }
        if (chartType === 'line') {
          return {
            ...base,
            type: 'line' as const,
            smooth: true,
            symbol: 'circle',
            symbolSize: 6,
            label: valueLabel,
          }
        }
        if (chartType === 'area') {
          return {
            ...base,
            type: 'line' as const,
            smooth: true,
            symbol: 'circle',
            symbolSize: 5,
            areaStyle: { opacity: 0.28 },
            label: valueLabel,
          }
        }
        return {
          ...base,
          type: 'bar' as const,
          barMaxWidth: 34,
          label: valueLabel,
        }
      })

      baseOption = {
        color: isDark ? CHART_PALETTE.dark : CHART_PALETTE.light,
        tooltip: {
          trigger: 'axis',
        },
        legend: {
          top: 0,
          right: 8,
          type: 'scroll',
        },
        grid: {
          left: 8,
          right: horizontal ? 56 : 16,
          bottom: needDataZoom ? 58 : horizontal ? 24 : 40,
          top: 44,
          containLabel: true,
        },
        // 横向模式：类目在 y 轴、数值在 x 轴
        xAxis: horizontal
          ? { type: 'value' as const }
          : { type: 'category' as const, data: categories },
        yAxis: horizontal
          ? {
              type: 'category' as const,
              data: categories,
              inverse: true,
              axisLabel: { width: 240, overflow: 'truncate' as const },
            }
          : { type: 'value' as const },
        dataZoom: needDataZoom
          ? [
              { type: 'inside', start: 0, end: Math.min(100, Math.round((15 / categories.length) * 100)) },
              { type: 'slider', height: 18, bottom: 8 },
            ]
          : undefined,
        series: seriesList,
      }
    }

    // 统一交给主题层补齐字体、字号阶梯、行高与双主题配色
    chart.setOption(enrichThemeOption(baseOption, isDark), true)

    const handleResize = () => chart.resize()
    const observer = new ResizeObserver(handleResize)
    observer.observe(containerRef.current)

    return () => {
      observer.disconnect()
    }
  }, [chartType, chartData, hasNumeric, hasData, selectedMetrics, numericCols, isDark, showValues])

  useEffect(() => {
    return () => {
      if (chartInstance.current) {
        chartInstance.current.dispose()
        chartInstance.current = null
      }
    }
  }, [])

  function exportImage() {
    if (!chartInstance.current) return
    const url = chartInstance.current.getDataURL({
      type: 'png',
      pixelRatio: 2,
      // 导出底色跟随当前主题，避免浅色主题导出成黑底
      backgroundColor: isDark ? CHART_SURFACE.dark : CHART_SURFACE.light,
    })
    const a = document.createElement('a')
    a.href = url
    a.download = `${title || 'dsh-db-chart'}.png`
    a.click()
  }

  if (!hasData) {
    return <div className="dshDbEmpty">无数据，无法生成图表</div>
  }

  if (!hasNumeric) {
    return (
      <div className="dshDbEmpty">
        <p>数据中未检测到可用数值指标列，无法生成图表。</p>
        <small style={{ opacity: 0.7 }}>请在包含数值统计、得分、数量或比率的表/视图上使用图表功能。</small>
      </div>
    )
  }

  return (
    <div className="dshDbChartWrapper">
      <div className="dshDbChartToolbar">
        <div className="dshDbChartTypeGroup" role="group" aria-label="图表类型">
          {(
            [
              { type: 'bar', label: '柱状图' },
              { type: 'line', label: '折线图' },
              { type: 'area', label: '面积图' },
              { type: 'pie', label: '饼图' },
            ] as const
          ).map(item => (
            <button
              key={item.type}
              type="button"
              className="dshDbChartTypeBtn"
              data-active={chartType === item.type}
              onClick={() => {
                setChartType(item.type)
                if (item.type === 'pie' && selectedMetrics.length > 1) {
                  setSelectedMetrics([selectedMetrics[0]!])
                }
              }}
            >
              {item.label}
            </button>
          ))}
          <span className="dshDbChartTypeDivider" aria-hidden="true" />
          <button
            type="button"
            className="dshDbChartTypeBtn"
            data-active={showValues}
            onClick={() => setShowValues(v => !v)}
            title={showValues ? '隐藏图上数值标签' : '在图上直接标注数值'}
            aria-pressed={showValues}
          >
            数值
          </button>
        </div>

        <div className="dshDbChartFilterItem">
          <label>维度(X轴):</label>
          <Select
            value={dimensionCol}
            ariaLabel="维度"
            options={result.columns.map(column => ({ value: column, label: column }))}
            onChange={setDimensionCol}
          />
        </div>

        <div className="dshDbChartFilterItem">
          <label htmlFor={metricId}>指标(Y轴)</label>
          {chartType === 'pie' ? (
            <Select key="single-metric" id={metricId} ariaLabel="指标" className="dshDbChartMetricSelect"
              value={selectedMetrics[0] ?? numericCols[0]}
              options={numericCols.map(col => ({ value: col, label: col }))}
              onChange={value => setSelectedMetrics([value])} />
          ) : (
            <Select key="multiple-metrics" multiple id={metricId} ariaLabel="指标" className="dshDbChartMetricSelect"
              value={selectedMetrics}
              options={numericCols.map(col => ({
                value: col,
                label: col,
                disabled: selectedMetrics.length === 1 && col === selectedMetrics[0],
              }))}
              onChange={setSelectedMetrics} />
          )}
        </div>

        <div className="dshDbChartFilterItem">
          <label>排序:</label>
          <Select
            value={sortOrder}
            ariaLabel="排序"
            options={[
              { value: 'none', label: '默认顺序' },
              { value: 'desc', label: '数值从高到低' },
              { value: 'asc', label: '数值从低到高' },
            ]}
            onChange={value => setSortOrder(value as SortOrder)}
          />
        </div>

        <div style={{ marginLeft: 'auto' }} title="导出当前图表为高清 PNG 图片">
          <Button size="sm" variant="ghost" onClick={exportImage}>
            📷 导出图片
          </Button>
        </div>
      </div>

      <div ref={containerRef} className="dshDbChartContainer" />
    </div>
  )
}

