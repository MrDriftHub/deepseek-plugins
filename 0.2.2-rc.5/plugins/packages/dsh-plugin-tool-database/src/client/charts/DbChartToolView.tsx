import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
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
import { CHART_SURFACE } from '../../shared/chart-tokens.js'
import { enrichThemeOption, stripCanvasTitle } from './theme.js'
import { useThemeMode } from './useThemeMode.js'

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

export interface DbChartToolViewProps {
  toolName?: string
  block?: any
  /**
   * 初次渲染是否折叠。
   *
   * 工具组里的那份默认折叠：图表已经由 Turn 卡片显示在回答下方，
   * 工具组展开时再画一张就是重复。
   */
  defaultCollapsed?: boolean
}

/** 头部是否会显示标题（默认占位「数据图表」不算）。 */
function hasHeaderTitle(title: string | undefined): boolean {
  return typeof title === 'string' && title.trim() !== '' && title !== '数据图表'
}

function extractChartPayload(block: any): {
  title: string
  chartType: string
  option: Record<string, unknown> | null
  error?: string
} {
  if (!block) return { title: '数据图表', chartType: 'chart', option: null }

  const call = block.call ?? block
  let args: any = {}
  if (typeof call?.argsRaw === 'string') {
    try { args = JSON.parse(call.argsRaw) } catch {}
  } else if (call?.args && typeof call.args === 'object') {
    args = call.args
  }

  const errObj = block.error ?? block.result?.error
  if (errObj) {
    const errorMsg = typeof errObj === 'string' ? errObj : (errObj.reason || errObj.message || JSON.stringify(errObj))
    return {
      title: args.title || '图表生成失败',
      chartType: args.chartType || 'chart',
      option: null,
      error: errorMsg,
    }
  }

  let resOption = block.meta?.option || block.result?.meta?.option
  let resTitle = block.meta?.title || block.result?.meta?.title
  let resType = block.meta?.chartType || block.result?.meta?.chartType

  const contentList = Array.isArray(block.content) ? block.content : (Array.isArray(block.result?.content) ? block.result.content : [])
  if (!resOption && contentList.length > 0) {
    for (const item of contentList) {
      if (item?.type === 'text' && typeof item.text === 'string') {
        const text = item.text.trim()
        const codeMatch = /```(?:echarts|json)?\s*([\s\S]*?)```/i.exec(text)
        const candidate = codeMatch ? codeMatch[1].trim() : text
        try {
          const parsed = JSON.parse(candidate)
          if (parsed && typeof parsed === 'object') {
            if (parsed.option) resOption = parsed.option
            else if (parsed.series || parsed.xAxis || parsed.yAxis) resOption = parsed
            if (parsed.title?.text && !resTitle) resTitle = parsed.title.text
            if (parsed.chartType && !resType) resType = parsed.chartType
          }
        } catch {}
      }
    }
  }

  const finalOption = resOption || args.option || null
  const title = resTitle || args.title || (finalOption?.title as any)?.text || '数据图表'
  const chartType = resType || args.chartType || 'chart'

  return { title, chartType, option: finalOption }
}

export function DbChartToolView({ toolName, block, defaultCollapsed = false }: DbChartToolViewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const chartInstance = useRef<echarts.ECharts | null>(null)
  const [collapsed, setCollapsed] = useState(defaultCollapsed)
  const isDark = useThemeMode()
  /** 卡片形态的 option（无画布标题），主题切换/还原用 */
  const displayOptionRef = useRef<Record<string, unknown> | null>(null)
  /** 导出用的 option（保留画布标题） */
  const exportOptionRef = useRef<Record<string, unknown> | null>(null)

  /**
   * 容器挂载/卸载回调。
   *
   * 「收起」和「配置」都会卸载图表容器，而 ECharts 实例仍绑在旧节点上；
   * 只清空 ref 不销毁实例的话，重新展开时 setOption 会打在一个脱离文档的
   * canvas 上，表现为图不见了。所以节点消失时一并销毁，重新挂载时再 init。
   */
  const attachContainer = useCallback((el: HTMLDivElement | null) => {
    containerRef.current = el
    if (el === null && chartInstance.current !== null) {
      try {
        chartInstance.current.dispose()
      } catch {
        // 已销毁的实例重复 dispose 无害
      }
      chartInstance.current = null
    }
  }, [])

  const payload = useMemo(() => extractChartPayload(block), [block])

  const renderChart = () => {
    const el = containerRef.current
    if (!el || !payload.option || collapsed) return
    if (el.clientWidth === 0 || el.clientHeight === 0) return

    if (!chartInstance.current) {
      chartInstance.current = echarts.init(el, undefined, { renderer: 'canvas' })
    }
    const chart = chartInstance.current

    // 工具卡片里的 option 可能来自任意模型/历史缓存，统一走主题层收敛字体与配色
    const themed = enrichThemeOption(payload.option, isDark)
    // 标题已显示在卡片头部：画布里不再重复，留白一并收掉；导出时用带标题的版本
    const display = hasHeaderTitle(payload.title) ? stripCanvasTitle(themed) : themed
    displayOptionRef.current = display
    exportOptionRef.current = themed

    try {
      chart.setOption(display, true)
      chart.resize()
    } catch (e) {
      console.warn('ECharts setOption error:', e)
    }
  }

  useEffect(() => {
    renderChart()

    const el = containerRef.current
    if (!el) return

    const observer = new ResizeObserver(() => {
      if (chartInstance.current) {
        chartInstance.current.resize()
      } else {
        renderChart()
      }
    })
    observer.observe(el)

    return () => {
      observer.disconnect()
    }
  }, [payload.option, collapsed, isDark])

  useEffect(() => {
    return () => {
      if (chartInstance.current) {
        chartInstance.current.dispose()
        chartInstance.current = null
      }
    }
  }, [])

  function exportImage() {
    const chart = chartInstance.current
    if (!chart) return
    // 导出的是独立图片，用带标题的版本渲染一次，导完切回卡片形态
    const exportOption = exportOptionRef.current
    const displayOption = displayOptionRef.current
    if (exportOption && exportOption !== displayOption) {
      try {
        chart.setOption(exportOption, true)
      } catch {
        // 标题版本渲染失败不影响出图
      }
    }
    const url = chart.getDataURL({
      type: 'png',
      pixelRatio: 2,
      backgroundColor: isDark ? CHART_SURFACE.dark : CHART_SURFACE.light,
    })
    if (displayOption && exportOption !== displayOption) {
      try {
        chart.setOption(displayOption, true)
      } catch {
        // 恢复失败时下次渲染会重置
      }
    }
    const a = document.createElement('a')
    a.href = url
    a.download = `${payload.title || 'chart'}.png`
    a.click()
  }

  if (payload.error) {
    return (
      <div className="dshDbChatChartCard dshDbChatChartError">
        <div className="dshDbChatChartHead">
          <div className="dshDbChatChartHeading">
            <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" style={{ color: 'var(--db-danger)' }}>
              <circle cx="8" cy="8" r="6" />
              <line x1="8" y1="5" x2="8" y2="8.5" />
              <circle cx="8" cy="11.5" r="0.5" fill="currentColor" />
            </svg>
            <span className="dshDbChatChartTitle">{payload.title}</span>
          </div>
        </div>
        <div className="dshDbChatChartBody" style={{ color: 'var(--db-danger)', padding: 12 }}>
          {payload.error}
        </div>
      </div>
    )
  }

  return (
    <div className="dshDbChatChartCard">
      <div className="dshDbChatChartHead">
        <div className="dshDbChatChartHeading">
          {payload.title && <span className="dshDbChatChartTitle">{payload.title}</span>}
        </div>
        <div className="dshDbChatChartActions">
          {!collapsed && payload.option && (
            <button
              type="button"
              className="dshDbChatChartBtn"
              onClick={exportImage}
              title="导出为高清 PNG 图片"
            >
              <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M8 2.5v8.5m-3.5-3.5L8 11l3.5-3.5M2.5 13.5h11"/></svg>
              <span>导出</span>
            </button>
          )}
          <button
            type="button"
            className="dshDbChatChartBtn"
            onClick={() => setCollapsed(prev => !prev)}
          >
            {collapsed ? '展开' : '收起'}
          </button>
        </div>
      </div>

      {!collapsed && (
        <div className="dshDbChatChartBody">
          {payload.option ? (
            <div ref={attachContainer} className="dshDbChatChartContainer" />
          ) : (
            <div className="dshDbChatChartEmpty">正在生成图表数据…</div>
          )}
        </div>
      )}
    </div>
  )
}
