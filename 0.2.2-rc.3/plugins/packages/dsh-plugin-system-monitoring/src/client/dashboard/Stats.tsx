import {Icon, type IconName} from '../components/Controls'

const tones={
  Users:'accent', Bot:'blue', Globe:'amber', ScanText:'green', FileWarning:'rd-error',
  Layers:'purple', Send:'blue', Timer:'amber', Wrench:'purple', CircleX:'rd-error',
  MessagesSquare:'slate', Download:'blue', Upload:'amber', Activity:'slate',
  CalendarDays:'purple', Percent:'green',
} satisfies Partial<Record<IconName,string>>

export type Metric = [icon:keyof typeof tones, label:string, value:string, exact?:string, hint?:string]

export function Stats({items}:{items:Metric[]}) {
  return <dl className="rd-stats" data-count={items.length}>
    {items.map(([icon,label,value,exact,hint])=>{
      const [number,unit]=value.split(' ')
      return <div key={label}>
        <dt>
          <i style={{color:'var(--'+tones[icon]+')'}}><Icon name={icon} size={18}/></i>
          <span title={hint}>{label}</span>
        </dt>
        <dd><b title={exact} data-long={number.length>8 || undefined}>
          {number}{unit && <small>{unit==='ms' || unit==='s'?' '+unit:unit}</small>}
        </b></dd>
      </div>
    })}
  </dl>
}
