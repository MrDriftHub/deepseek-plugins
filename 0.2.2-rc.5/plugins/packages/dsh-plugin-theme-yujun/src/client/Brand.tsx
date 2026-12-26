import type { ReactNode } from 'react'
import type { HeroBrandMarkOwnerProps, HeroFrameOwnerProps } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { SidebarBrandMarkOwnerProps } from '@deepseek-ai/dsh-client-ui-sidebar/client'
import { name } from '../../appearance.json'
import iconUrl from '../../icon.svg'
import styles from './home.css?inline'

export function BrandMark({ size }: HeroBrandMarkOwnerProps | SidebarBrandMarkOwnerProps) {
  return <img alt="" src={iconUrl} width={size} height={size} style={{ display: 'block' }} />
}

export function BrandName() {
  return <span style={{
    fontFamily: '"Songti SC", STSong, "Noto Serif CJK SC", SimSun, "Times New Roman", serif',
    fontWeight: 700, fontSize: 22, lineHeight: '24px', letterSpacing: '.02em',
    whiteSpace: 'nowrap', marginInlineStart: 4,
  }}>{name}</span>
}

// Keep the same child position when leaving the home screen. The host owns
// the headline, composer, draft and workspace, including embedded views.
export function Landscape({ hero, children }: HeroFrameOwnerProps & { children: ReactNode }) {
  return (
    <>
      {hero && <div className="fangxu-landscape" aria-hidden="true"><style>{styles}</style></div>}
      {children}
    </>
  )
}
