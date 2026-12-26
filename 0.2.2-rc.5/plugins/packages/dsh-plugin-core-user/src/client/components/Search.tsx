import { IconSearchOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'

export function Search({ text, change, placeholder }: { text: string; change(q: string): void; placeholder: string }) {
  return <label className="cu-search"><IconSearchOutlineRegular size={16}/>
    <input type="search" aria-label={placeholder} placeholder={placeholder} value={text}
      onChange={e => change(e.currentTarget.value)} maxLength={128}/></label>
}
