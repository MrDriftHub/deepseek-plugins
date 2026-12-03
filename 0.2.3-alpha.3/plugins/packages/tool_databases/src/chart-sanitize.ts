/**
 * ECharts option 消毒层。
 *
 * `db_chart` 的 option 可能来自模型、旧会话或任意缓存 JSON，最终交给 ECharts
 * 渲染。tooltip 默认 `renderMode: 'html'`：`tooltip.formatter` 的返回值会被拼进
 * 宿主页面的 `innerHTML`，字符串 formatter 里因此可以夹带 `<img onerror=...>`；
 * `extraCssText` 则会作为 style 属性注入，`appendToBody` 还能把节点挂到页面级。
 *
 * 这里在渲染入口（`enrichThemeOption`）统一做定向清洗：
 * - 强制 `tooltip.renderMode = 'richText'`，让提示框走 canvas 文本渲染；
 * - 删除字符串（以及任何非函数）formatter —— 函数 formatter 的返回值由
 *   ECharts 当文本处理，且本插件自己注入的 `series.label.formatter` /
 *   `xAxis.axisLabel.formatter` 都是函数，不在 tooltip 内，清洗不会碰到；
 * - 删除 `extraCssText` 与 `appendToBody`，提示框样式只允许主题层写入。
 *
 * 递归遍历 `baseOption`、`media[].option` 以及任意层级的 `tooltip` 键（含 series
 * 级 tooltip）；共享引用用 WeakSet 防止死循环。
 * @module dsh-db/chart-sanitize
 */

type Dict = Record<string, unknown>

function isDict(value: unknown): value is Dict {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * 清洗单个 tooltip 配置对象。
 * @param value - tooltip 配置（对象、数组或其他类型）。
 */
function sanitizeTooltip(value: unknown): void {
  if (Array.isArray(value)) {
    for (const item of value) sanitizeTooltip(item)
    return
  }
  if (!isDict(value)) return
  value.renderMode = 'richText'
  // 函数 formatter 只输出 canvas 文本，保留；字符串/对象等一律删除。
  if (typeof value.formatter !== 'function') delete value.formatter
  delete value.extraCssText
  delete value.appendToBody
}

/**
 * 递归清洗 ECharts option。原地修改并返回同一对象，渲染入口只需调用一次。
 * @param option - 任意来源的 option。
 * @returns 已清洗的同一对象。
 */
export function sanitizeChartOption<T extends Dict>(option: T): T {
  if (!isDict(option)) return option
  const seen = new WeakSet<object>()

  const visit = (value: unknown): void => {
    if (typeof value !== 'object' || value === null) return
    if (seen.has(value)) return
    seen.add(value)

    if (Array.isArray(value)) {
      for (const item of value) visit(item)
      return
    }
    if (!isDict(value)) return

    for (const [key, child] of Object.entries(value)) {
      if (key === 'tooltip') sanitizeTooltip(child)
      // tooltip 自身内部不会再嵌套 tooltip，但保守起见继续递归其 textStyle 等。
      visit(child)
    }
  }

  visit(option)
  return option
}
