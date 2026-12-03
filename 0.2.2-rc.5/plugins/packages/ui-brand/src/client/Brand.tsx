import type { HeroBrandMarkOwnerProps } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots'
import iconUrl from '../../icon.svg'
import heroStyles from './home.css?inline'
import type { NS } from './locales.ts'

const maskImage = `url(${JSON.stringify(iconUrl)})`

export function BrandMark({ size, className }: HeroBrandMarkOwnerProps) {
  return (
    <span
      aria-hidden="true"
      className={className}
      style={{
        display: 'inline-block', width: size, height: size, flex: 'none',
        backgroundColor: 'currentColor',
        mask: `${maskImage} center / contain no-repeat`,
      }}
    />
  )
}

export function BrandName() {
  return <span style={{ fontSize: 18, fontWeight: 600, whiteSpace: 'nowrap' }}>方序</span>
}

export function HomeBrand({ size, t }: HeroBrandMarkOwnerProps & { t: TranslateNS<typeof NS> }) {
  return (
    <span className="fangxu-home-brand">
      <style>{heroStyles}</style>
      <BrandMark size={size} />
      <span className="fangxu-home-greeting">{t('greeting')}</span>
    </span>
  )
}
