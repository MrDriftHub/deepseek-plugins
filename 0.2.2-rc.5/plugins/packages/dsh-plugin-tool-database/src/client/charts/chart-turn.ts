/**
 * Turn 级图表投影：把 `db_chart` 的结算结果挂到本轮（Turn）上。
 *
 * 背景：`db_chart` 的渲染结果原本只出现在工具调用卡片里（可折叠的工具组内部），
 * 而用户要的是「对话回复里能直接看到图」。DSH 的做法是注册一个
 * ConversationNodeDefinition，把结算数据发布到 Turn 上，再由
 * `conversation.chat.turnTail` 列表座位在收尾正文下方渲染卡片 —— 该座位独立于
 * 工具组的展开状态。
 *
 * 数据完全从已持久化的 `tool/call` + `tool/result` 事件推导，因此会话重放不依赖
 * 宿主改动，也不需要额外的呈现元数据。
 * @module dsh-db/client/chart-turn
 */

/** 生成图表的工具名（宿主侧 defineTool 的 name）。 */
export const DB_CHART_TOOL = 'db_chart'

/** 发布到 Turn 上的数据键。 */
export const DB_CHART_TURN_KEY = 'dsh-db-chart'

/** 一张可直接渲染的图表。 */
export interface DbChartTurnItem {
  /** 产生它的工具调用 id，用作 React key。 */
  readonly callId: string
  /** 结算事件的序号，用于按 Turn 结束点截断。 */
  readonly seq: number
  readonly title: string
  readonly chartType: string
  readonly option: Record<string, unknown>
}

/** 一个 Turn 产出的图表集合。 */
export interface DbChartTurnData {
  readonly charts: readonly DbChartTurnItem[]
}

interface ToolCall {
  readonly name: string
  readonly time: number
}

interface TurnState {
  readonly turn: number
  readonly calls: ReadonlyMap<string, ToolCall>
  readonly charts: readonly DbChartTurnItem[]
}

/** 从工具返回的 markdown 正文里还原 option。 */
export function parseChartContent(content: unknown): { title: string; chartType: string; option: Record<string, unknown> } | null {
  if (!Array.isArray(content)) return null
  for (const block of content) {
    if (!block || typeof block !== 'object') continue
    const item = block as { type?: unknown; text?: unknown }
    if (item.type !== 'text' || typeof item.text !== 'string') continue

    const text = item.text
    const fence = /```(?:echarts|json)?\s*\n([\s\S]*?)```/i.exec(text)
    const candidate = (fence ? fence[1] : '').trim()
    if (!candidate.startsWith('{')) continue

    let option: unknown
    try {
      option = JSON.parse(candidate)
    } catch {
      continue
    }
    if (!option || typeof option !== 'object') continue

    const heading = /^###\s*📊\s*(.+?)\s*\[(\w+)\]/m.exec(text)
    const titleFromOption = (option as { title?: { text?: unknown } }).title?.text
    const title = heading?.[1]
      ?? (typeof titleFromOption === 'string' ? titleFromOption : '')
      ?? ''
    const chartType = heading?.[2] ?? 'chart'

    return {
      title: title.trim() || '数据图表',
      chartType,
      option: option as Record<string, unknown>,
    }
  }
  return null
}

/**
 * 从一次工具结果里取出图表数据。
 *
 * 正路是 `presentationMeta`（结构化 `{title, chartType, option}`，0.5.9 起模型正文
 * 不再携带 option）。旧会话的结果把 option 写在正文 markdown 里，这里保留解析分支
 * 以便会话重放还能显示历史图表。
 * @param data - `tool/result` 事件的 data。
 * @returns 图表数据，取不到则为 null。
 */
export function chartPayloadFromResult(data: unknown): { title: string; chartType: string; option: Record<string, unknown> } | null {
  const event = data as { meta?: unknown; message?: { content?: unknown } } | null
  const meta = event?.meta as { title?: unknown; chartType?: unknown; option?: unknown } | null | undefined
  if (meta && typeof meta === 'object' && meta.option && typeof meta.option === 'object') {
    return {
      title: typeof meta.title === 'string' && meta.title.trim() !== '' ? meta.title.trim() : '数据图表',
      chartType: typeof meta.chartType === 'string' ? meta.chartType : 'chart',
      option: meta.option as Record<string, unknown>,
    }
  }
  return parseChartContent(event?.message?.content)
}

/**
 * 本轮已结算的图表，按序号截断到 Turn 结束点。
 * @param data - 发布在 Turn 上的图表数据。
 * @param bound - 截止序号；默认不截断。
 * @returns 按结算顺序排列的图表项。
 */
export function chartsForClosing(
  data: Readonly<DbChartTurnData> | undefined,
  bound: number = Number.POSITIVE_INFINITY,
): readonly DbChartTurnItem[] {
  return data === undefined ? [] : data.charts.filter(chart => chart.seq <= bound)
}

/** turnTail 座位收到的 owner 货币（结构等价于 ui-chat 的 TurnTailOwnerProps）。 */
export interface DbChartTurnOwner {
  readonly turn?: { readonly data?: Map<string, unknown>; readonly end?: { readonly seq: number } | null }
  readonly seq?: number
}

/**
 * 从 owner 里挑出本轮要渲染的图表。
 * @param owner - turnTail owner。
 * @returns 图表数据，或 null 表示本轮没有图表。
 */
export function selectDbCharts(owner: DbChartTurnOwner): DbChartTurnData | null {
  const data = owner.turn?.data?.get(DB_CHART_TURN_KEY) as DbChartTurnData | undefined
  const bound = owner.turn?.end?.seq ?? owner.seq ?? Number.POSITIVE_INFINITY
  const charts = chartsForClosing(data, bound)
  return charts.length === 0 ? null : { charts }
}

/**
 * Turn 级累加器：只做数据投影，不产出任何视图节点。
 *
 * 与 ui-schedule 的 `schedule-created` 同构：Turn 归属由 Conversation Location
 * 索引保证，这里只负责收集本轮内 `db_chart` 的结算结果。
 */
export const dbChartTurnDefinition = {
  kind: DB_CHART_TURN_KEY,

  match(event: any): { id: string; role: 'start' | 'update' } | null {
    if (!event || typeof event !== 'object') return null
    if (event.type === 'turn/start') return { id: String(event.data.turn), role: 'start' }
    if (event.type === 'tool/call') return { id: String(event.data.turn), role: 'update' }
    // 只认 append 来源的 surface 事件，替换副本不进人类可读的对话流
    if (event.type === 'tool/result' && event.surfaceOp === 'append') {
      return { id: String(event.data.turn), role: 'update' }
    }
    return null
  },

  start(_context: unknown, match: any): TurnState {
    return { turn: match.event.data.turn, calls: new Map(), charts: [] }
  },

  update(context: { state: TurnState }, match: any): TurnState {
    const event = match.event

    if (event.type === 'tool/call') {
      const calls = new Map(context.state.calls)
      calls.set(String(event.data.callId), { name: event.data.name, time: event.seq })
      return { ...context.state, calls }
    }

    if (event.type !== 'tool/result') return context.state

    const callId = String(event.data.message?.source?.callId ?? '')
    const call = context.state.calls.get(callId)
    if (call?.name !== DB_CHART_TOOL) return context.state
    if (event.data.message?.isError === true) return context.state

    const payload = chartPayloadFromResult(event.data)
    if (payload === null) return context.state

    return {
      ...context.state,
      charts: [...context.state.charts, { ...payload, callId, seq: event.seq }],
    }
  },

  buildLocationData(context: { state?: TurnState }, scope: string, previous: any): unknown {
    if (scope !== 'turn' || context.state === undefined) return null
    const state = context.state
    if (
      previous?.kind === 'turn'
      && previous.turn === state.turn
      && previous.key === DB_CHART_TURN_KEY
      && previous.value?.charts === state.charts
    ) {
      return previous
    }
    return {
      kind: 'turn',
      turn: state.turn,
      key: DB_CHART_TURN_KEY,
      value: { charts: state.charts },
    }
  },
}
