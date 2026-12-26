import { type Item } from '../../contracts/management'
import { Picker } from './Picker'

export function ScopeSelect({ label, empty, ids, value, setValue, data, disabled }: {
  label: string; empty: string; ids: (string | null)[]; value: string | null
  setValue(id: string | null): void; data: Item[]; disabled?: boolean
}) {
  const names = new Map(data.map(item => [item.id, item.name]))
  return <div className="cu-field"><span>{label}</span>
    <Picker label={label} disabled={disabled} value={value ?? 'none'}
      items={ids.map(id => ({id:id ?? 'none', label:id ? names.get(id) ?? '—' : empty}))}
      onChange={id => setValue(id === 'none' ? null : id)}/>
  </div>
}
