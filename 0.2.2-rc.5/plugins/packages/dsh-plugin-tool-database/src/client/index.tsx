import type { Context } from '@deepseek-ai/cordis'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import { IconDatabaseOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import { observeAccess, type AccessState } from './authorization.js'
import { DbPanel } from './panel/DbPanel.js'
import { DbChartToolView } from './charts/DbChartToolView.js'
import { DbChartTurnCard } from './charts/DbChartTurnCard.js'
import { dbChartTurnDefinition, selectDbCharts } from './charts/chart-turn.js'
import { installChatEchartsObserver } from './charts/ChatEchartsObserver.js'
import { installDbStyles } from './styles/index.js'

interface SlotsService {
  inject(name: string, callback: () => unknown): void
  register(options: Record<string, unknown>, component: unknown): unknown
}

interface ConversationEventsService {
  events: { register(definition: unknown): (() => void) | void }
}

const PANEL_ID = 'dsh-db' as MainPanelId
export const inject = ['slots', 'layout']

function* mountManagement(ctx: Context) {
  function ManagementPanel() {
    return <DbPanel canQuery canEdit />
  }
  yield () => {
    if (ctx.layout.panelInfo.getSnapshot().activePanelId === PANEL_ID) ctx.layout.selectPanel(null)
  }
  yield ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: PANEL_ID }, ManagementPanel))
  yield ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
    name: 'sidebar.panellist', id: PANEL_ID, order: 40, label: () => '数据库查询',
  }, IconDatabaseOutlineRegular))
}
/** 工具组里的图表行：默认折叠，展开才渲染图表。 */
function DbChartToolRow(props: { toolName?: string; block?: unknown }) {
  return <DbChartToolView {...props} defaultCollapsed />
}

export function apply(ctx: Context): void {
  const slots = ctx.get('slots') as SlotsService
  ctx.effect(() => installDbStyles(), 'dsh-db: styles')
  ctx.effect(() => installChatEchartsObserver(), 'dsh-db: chat echarts observer')

  // 0. Turn 级图表：把 db_chart 的结算结果发布到本轮，由 turnTail 座位渲染在
  //    收尾正文下方 —— 独立于可折叠的工具组，回复里直接可见。
  //    等会话服务就绪再注册；服务缺失时静默降级（图表仍出现在工具卡片里）。
  ctx.inject(['uiConversation'], (scope: Context) => {
    const conversation = scope.get('uiConversation') as ConversationEventsService | undefined
    if (!conversation?.events?.register) return
    scope.effect(() => {
      const dispose = conversation.events.register(dbChartTurnDefinition)
      return () => {
        if (typeof dispose === 'function') dispose()
      }
    }, 'dsh-db: turn chart definition')
  })

  // 1. 工具组内部：默认折叠的一行。图表已经由 Turn 卡片显示在回答下方，
  //    这里再画一张会造成「同一张图出现两次」，展开才渲染。
  slots.inject('tool.call.toolview', () =>
    slots.register({ name: 'tool.call.toolview', key: 'db_chart' }, DbChartToolRow))

  // 2. 对话回复正文下方的图表卡片（工具组之外，始终可见）
  slots.inject('conversation.chat.turnTail', () =>
    slots.register({ name: 'conversation.chat.turnTail', id: 'dsh-db-chart', order: 30, select: selectDbCharts }, DbChartTurnCard))

  ctx.inject(['access.state'], scope => {
    const access = scope.get('access.state') as AccessState
    scope.effect(() => observeAccess(access, () =>
      scope.effect(() => mountManagement(scope), 'dsh-db: management panel')
    ), 'dsh-db: access state')
  })
}
