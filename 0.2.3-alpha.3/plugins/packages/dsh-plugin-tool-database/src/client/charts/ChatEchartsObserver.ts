/**
 * 监视对话 DOM，把 markdown 里的 echarts 代码块渲染成可交互图表（流式防抖、跟随主题）。
 * @module dsh-db/client/ChatEchartsObserver
 */

import * as echarts from 'echarts'
import { CHART_SURFACE } from '../../shared/chart-tokens.js'
import { enrichThemeOption, isDarkTheme, stripCanvasTitle } from './theme.js'

interface ActiveChart {
  chart: echarts.ECharts
  /** 原始 option，主题切换时用于重新 enrich */
  raw: Record<string, unknown>
  isDark: boolean
  /** 卡片头部显示的标题；非空时画布内不重复画标题 */
  titleText: string
  /** 卡片本体，节点被移出文档时一并清理 */
  card: HTMLElement
  /** 被隐藏的原始代码块，恢复显示时要还原 */
  target: HTMLElement
  /** 原始 pre，用来摘掉渲染标记以便重新渲染 */
  pre: HTMLElement
  /** 保存引用，卸载/节点移除时必须 disconnect，否则观察器常驻。 */
  resizeObserver: ResizeObserver
  /** 被隐藏前的 display，恢复时不要一律清空。 */
  previousDisplay: string
}

const activeCharts = new Map<HTMLElement, ActiveChart>()
const debounceTimers = new Map<HTMLElement, ReturnType<typeof setTimeout>>()
/** 所有待触发的防抖定时器，disposer 统一清理。 */
const pendingTimers = new Set<ReturnType<typeof setTimeout>>()

function tryParseEchartsJson(text: string): Record<string, unknown> | null {
  let trimmed = text.trim()
  if (trimmed.startsWith('```')) {
    trimmed = trimmed.replace(/^```[a-zA-Z0-9_-]*\s*\n?/, '').replace(/\n?```\s*$/, '').trim()
  }
  if (!trimmed.startsWith('{') || !trimmed.endsWith('}')) return null
  try {
    const obj = JSON.parse(trimmed)
    if (obj && typeof obj === 'object' && ('series' in obj || 'xAxis' in obj || 'yAxis' in obj)) {
      return obj as Record<string, unknown>
    }
  } catch {
    // 宽松补丁：清理末尾逗号、未引用的键名
  }
  try {
    const sanitized = trimmed
      .replace(/\/\/.*$/gm, '')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/,\s*([}\]])/g, '$1')
      .replace(/([{,]\s*)([a-zA-Z_$][a-zA-Z0-9_$]*)\s*:/g, '$1"$2":')
      .replace(/'([^'\\]*(?:\\.[^'\\]*)*)'/g, '"$1"')
    const obj = JSON.parse(sanitized)
    if (obj && typeof obj === 'object' && ('series' in obj || 'xAxis' in obj || 'yAxis' in obj)) {
      return obj as Record<string, unknown>
    }
  } catch {
    // 仍未闭合，忽略解析
  }
  return null
}

function escapeHtml(str: string): string {
  return str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

const CODE_ICON = `<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="10 4 14 8 10 12"/><polyline points="6 12 2 8 6 4"/></svg>`
const CHART_ICON = `<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="8" width="3" height="6" rx="0.5"/><rect x="6.5" y="4" width="3" height="10" rx="0.5"/><rect x="11" y="2" width="3" height="12" rx="0.5"/></svg>`
const EXPORT_ICON = `<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 2.5v8.5m-3.5-3.5L8 11l3.5-3.5M2.5 13.5h11"/></svg>`

/** 释放一张图表相关的全部资源，并恢复被它隐藏的原始代码块。 */
function disposeEntry(entry: ActiveChart): void {
  try {
    entry.resizeObserver.disconnect()
  } catch {
    // 已断开的 observer 重复 disconnect 无害
  }
  try {
    entry.chart.dispose()
  } catch {
    // 已销毁的实例重复 dispose 无害
  }
  entry.card.remove()
  entry.target.style.display = entry.previousDisplay
  entry.pre.removeAttribute('data-echarts-rendered')
}

function renderCodeBlockChart(preElement: HTMLElement, option: Record<string, unknown>) {
  if (preElement.getAttribute('data-echarts-rendered') === 'true') return
  preElement.setAttribute('data-echarts-rendered', 'true')

  const card = document.createElement('div')
  card.className = 'dshDbChatChartCard dshDbMarkdownChartCard'

  const head = document.createElement('div')
  head.className = 'dshDbChatChartHead'

  const rawTitle = (option.title as any)?.text
  const titleText = typeof rawTitle === 'string' && rawTitle.trim() ? rawTitle.trim() : ''

  head.innerHTML = `
    <div class="dshDbChatChartHeading">
      ${titleText ? `<span class="dshDbChatChartTitle" title="${escapeHtml(titleText)}">${escapeHtml(titleText)}</span>` : ''}
    </div>
    <div class="dshDbChatChartActions">
      <button type="button" class="dshDbChatChartBtn" data-action="toggle-code" aria-label="切换源码与图表">
        ${CODE_ICON}
        <span class="dshDbChatChartBtnText">代码</span>
      </button>
      <button type="button" class="dshDbChatChartBtn" data-action="export" title="导出为高清 PNG 图片" aria-label="导出图片">
        ${EXPORT_ICON}
        <span>导出</span>
      </button>
    </div>
  `

  const body = document.createElement('div')
  body.className = 'dshDbChatChartBody'

  const chartBox = document.createElement('div')
  chartBox.className = 'dshDbChatChartContainer'
  body.appendChild(chartBox)

  card.appendChild(head)
  card.appendChild(body)

  const target = (preElement.closest('.md-code-block') as HTMLElement) || preElement
  const previousDisplay = target.style.display
  target.style.display = 'none'
  target.parentNode?.insertBefore(card, target)

  const isDark = isDarkTheme()
  const chart = echarts.init(chartBox, undefined, { renderer: 'canvas' })
  const resizeObserver = new ResizeObserver(() => {
    if (chartBox.clientWidth > 0 && chartBox.clientHeight > 0) {
      chart.resize()
    }
  })
  resizeObserver.observe(chartBox)
  activeCharts.set(chartBox, {
    chart,
    raw: option,
    isDark,
    titleText,
    card,
    target,
    pre: preElement,
    resizeObserver,
    previousDisplay,
  })

  const finalOption = enrichThemeOption(option, isDark)
  // 头部有标题时画布不再重复，并把留白一起收掉
  const displayOption = titleText === '' ? finalOption : stripCanvasTitle(finalOption)

  try {
    chart.setOption(displayOption, true)
    chart.resize()
  } catch (err) {
    console.warn('Chat ECharts render error:', err)
  }

  const toggleBtn = head.querySelector('[data-action="toggle-code"]') as HTMLButtonElement | null
  if (toggleBtn) {
    let showCode = false
    toggleBtn.addEventListener('click', () => {
      showCode = !showCode
      if (showCode) {
        target.style.display = 'block'
        chartBox.style.display = 'none'
        toggleBtn.innerHTML = `${CHART_ICON}<span class="dshDbChatChartBtnText">图表</span>`
      } else {
        target.style.display = 'none'
        chartBox.style.display = 'block'
        chart.resize()
        toggleBtn.innerHTML = `${CODE_ICON}<span class="dshDbChatChartBtnText">代码</span>`
      }
    })
  }

  const exportBtn = head.querySelector('[data-action="export"]') as HTMLButtonElement | null
  if (exportBtn) {
    exportBtn.addEventListener('click', () => {
      // 导出的是独立图片，画布标题要还原；导完再按卡片形态藏回去
      if (titleText) {
        try {
          chart.setOption(finalOption, true)
        } catch {
          // 标题恢复失败不影响出图
        }
      }
      const url = chart.getDataURL({
        type: 'png',
        pixelRatio: 2,
        backgroundColor: isDark ? CHART_SURFACE.dark : CHART_SURFACE.light,
      })
      if (titleText) {
        try {
          chart.setOption(displayOption, true)
        } catch {
          // 恢复失败时下次渲染会重置
        }
      }
      const a = document.createElement('a')
      a.href = url
      a.download = `${titleText || 'chart'}.png`
      a.click()
    })
  }
}

function processCandidatePre(pre: HTMLElement) {
  if (pre.getAttribute('data-echarts-rendered') === 'true') return
  // 已经在我们自己的图表卡片里：卡片内部的 pre 不能再套一层图
  if (pre.closest('.dshDbChatChartCard')) return
  const code = pre.querySelector('code') || pre

  const wrapper = pre.closest('.md-code-block')
  const banner = wrapper?.querySelector('[data-code-block-banner]')
  const bannerText = banner?.textContent?.toLowerCase() || ''
  const isEchartsLang =
    bannerText.includes('echarts') ||
    code.classList.contains('language-echarts') ||
    code.classList.contains('lang-echarts') ||
    pre.classList.contains('language-echarts') ||
    pre.classList.contains('lang-echarts')

  const text = code.textContent || ''
  if (!isEchartsLang && !text.includes('"series"') && !text.includes("'series'") && !text.includes('series:')) {
    return
  }

  // 防抖等待流式输出闭合
  const existingTimer = debounceTimers.get(pre)
  if (existingTimer) {
    clearTimeout(existingTimer)
    pendingTimers.delete(existingTimer)
  }

  const timer = setTimeout(() => {
    pendingTimers.delete(timer)
    debounceTimers.delete(pre)
    // 节点可能已被虚拟化移除，避免给脱离文档的 pre 建图
    if (!pre.isConnected) return
    const opt = tryParseEchartsJson(code.textContent || '')
    if (opt) {
      renderCodeBlockChart(pre, opt)
    }
  }, 150)

  debounceTimers.set(pre, timer)
  pendingTimers.add(timer)
}

function checkNode(node: Node | null) {
  if (!node) return
  const el = node.nodeType === 1 ? (node as HTMLElement) : node.parentElement
  if (!el) return
  const pre = el.tagName === 'PRE' ? el : el.closest('pre')
  if (pre) {
    processCandidatePre(pre as HTMLElement)
    return
  }
  const pres = el.querySelectorAll('pre')
  pres.forEach(p => processCandidatePre(p))
}

export function installChatEchartsObserver(): () => void {
  /**
   * 清理已被移出文档的图表。
   *
   * 聊天列表虚拟化/切会话时，卡片节点会被移除，但 ECharts 实例和
   * `data-echarts-rendered` 标记都还在：实例泄漏，且原代码块被永久隐藏，
   * 消息回到视口时图表就再也出不来。这里把三者一起复位，让下一轮扫描重画。
   */
  const pruneDetached = () => {
    for (const [box, entry] of [...activeCharts]) {
      if (box.isConnected) continue
      activeCharts.delete(box)
      disposeEntry(entry)
    }
  }

  // 全文档扫描只作为兜底：日常增量由 MutationObserver 驱动，避免每秒
  // querySelectorAll('pre')。3s 只是下限，这里取 5s 进一步降低开销。
  const scanAll = () => {
    if (typeof document === 'undefined') return
    pruneDetached()
    const pres = document.querySelectorAll('pre')
    pres.forEach(p => processCandidatePre(p))
  }

  scanAll()

  const mutation = new MutationObserver(mutations => {
    let removed = false
    for (const m of mutations) {
      if (m.type === 'characterData') {
        checkNode(m.target)
      } else if (m.type === 'childList') {
        // 只检查新增节点，不再对 m.target 整棵子树 querySelectorAll。
        for (const node of m.addedNodes) checkNode(node)
        if (m.removedNodes.length > 0) removed = true
      }
    }
    if (removed) pruneDetached()
  })

  mutation.observe(document.body, {
    childList: true,
    subtree: true,
    characterData: true,
  })

  const interval = setInterval(scanAll, 5000)

  // 主题切换时重绘已渲染图表，避免暗色配色遗留在浅色页面上
  const rerenderForTheme = () => {
    const next = isDarkTheme()
    for (const entry of activeCharts.values()) {
      if (entry.isDark === next) continue
      entry.isDark = next
      try {
        // 与首次渲染保持同一形态：头部有标题时画布内不重复
        const themed = enrichThemeOption(entry.raw, next)
        entry.chart.setOption(entry.titleText === '' ? themed : stripCanvasTitle(themed), true)
      } catch {
        // 单图失败不影响其他图表
      }
    }
  }
  const themeObserver = new MutationObserver(rerenderForTheme)
  for (const target of [document.documentElement, document.body]) {
    target && themeObserver.observe(target, {
      attributes: true,
      attributeFilter: ['data-ds-dark-theme', 'data-theme', 'data-color-scheme', 'class'],
    })
  }
  const media = window.matchMedia?.('(prefers-color-scheme: dark)')
  media?.addEventListener?.('change', rerenderForTheme)

  return () => {
    clearInterval(interval)
    mutation.disconnect()
    themeObserver.disconnect()
    media?.removeEventListener?.('change', rerenderForTheme)
    for (const timer of pendingTimers) clearTimeout(timer)
    pendingTimers.clear()
    debounceTimers.clear()
    // 恢复被图表隐藏的原始代码块、移除卡片、disconnect ResizeObserver。
    for (const [box, entry] of [...activeCharts]) {
      activeCharts.delete(box)
      disposeEntry(entry)
    }
  }
}
