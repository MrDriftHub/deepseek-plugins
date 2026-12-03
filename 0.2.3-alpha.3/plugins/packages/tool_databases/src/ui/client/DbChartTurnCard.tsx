/**
 * Turn 尾部的图表卡片：在收尾正文下方、工具组之外渲染本轮生成的统计图。
 *
 * 座位是 list 型，每个 Turn 都会求值一次，因此这里自行把「没有图表」的 Turn
 * 收敛成 null，避免占位。
 * @module dsh-db/client/DbChartTurnCard
 */

import { DbChartToolView } from './DbChartToolView.js'
import { selectDbCharts, type DbChartTurnOwner } from './chart-turn.js'

export type DbChartTurnCardProps = DbChartTurnOwner

export function DbChartTurnCard(props: DbChartTurnCardProps) {
  const matched = selectDbCharts(props)
  if (matched === null) return null

  return (
    <div className="dshDbTurnCharts">
      {matched.charts.map(chart => (
        <div key={chart.callId} className="dshDbTurnChartItem">
          <DbChartToolView
            block={{
              meta: {
                option: chart.option,
                title: chart.title,
                chartType: chart.chartType,
              },
            }}
          />
        </div>
      ))}
    </div>
  )
}
