import { Tooltip } from '@deepseek-ai/dsh-client-ui-primitives'
import { type Item } from '../../contracts/management'

export function Names({ items }: { items: Item[] }) {
  if (!items.length) return <span className="cu-muted">—</span>
  return <Tooltip label={items.map(item => item.name).join('、')} portal>
    <span className="cu-names"><span>{items[0]!.name}</span>
      {items.length > 1 && <small>+{items.length - 1}</small>}</span>
  </Tooltip>
}
