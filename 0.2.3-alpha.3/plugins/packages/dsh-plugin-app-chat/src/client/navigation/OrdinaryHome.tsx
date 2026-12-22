import * as React from 'react'
import type { PropsRenderSlots } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface SlotMap {
    'ordinary-chat.hero.frame': SlotMap['conversation.hero.frame']
    'ordinary-chat.hero.brand.mark': SlotMap['conversation.hero.brand.mark']
  }
}

export const heroSlots = {
  'ordinary-chat.hero.frame': { kind: 'hoc', scope: 'root' },
  'ordinary-chat.hero.brand.mark': { kind: 'single', scope: 'root' },
} as const

export type NativeHome = PropsRenderSlots<keyof typeof heroSlots> & {
  openWorkspace(id: string, adopt: (id: string) => void): Promise<void>
  renderFactorySlot(name: 'conversation.content', props: object): React.ReactNode
}

// The resident composer accepts input directly when Hero workspace gating is off.
export function home(ctx: { locale: { bind(namespace: string): (key: string) => string } }) {
  return function OrdinaryHome({ openWorkspace, renderFactorySlot, renderSlot }: NativeHome) {
    const t = ctx.locale.bind('conversation')
    // This shell owns the blank home. The inner content only supplies the unlocked composer.
    const children = <>
      <div className="ui-chat-heading">
        {renderSlot('ordinary-chat.hero.brand.mark', { size: 32 })}
        <strong>{t('hero.headline')}</strong>
        <span className="ui-chat-preview">{t('hero.preview')}</span>
      </div>
      <div className="ui-chat-composition">
        {renderFactorySlot('conversation.content', {
          variant: 'main', phase: 'hero', hero: false, onWorkspaceSelected: openWorkspace,
        })}
      </div>
    </>
    return <div className="ui-chat-landing">
      <style>{landingStyle}</style>
      {renderSlot('ordinary-chat.hero.frame', { hero: true }, { children })}
    </div>
  }
}

const landingStyle = `
.ui-chat-landing { position:relative; isolation:isolate; box-sizing: border-box; width:100%; height:100%; min-height:0; display:flex;
  flex-direction:column; justify-content:center; padding-top:max(22px,var(--dsh-frame-top-clearance,0px)); }
.ui-chat-heading { display:flex; align-items:flex-start; justify-content:center; gap:8px; margin:0 12px 22px;
  line-height:32px; font-size:25px; letter-spacing:.04em; text-align:center }
.ui-chat-heading strong { font-weight:600 }
.ui-chat-preview { white-space:nowrap; border-radius:12px; font-size:12px; font-weight:500; line-height:21px;
  padding:0 8px; letter-spacing:normal; color:var(--dsw-alias-brand-primary-new-colorprimary-new-color,Highlight);
  background:var(--dsw-alias-bg-secondary,rgba(90,134,240,.14)) }
.ui-chat-composition { align-self:center; flex:0 1 auto; min-height:110px; display:flex; flex-direction:column;
  width:calc(100% + clamp(0px,100% - 772px,56px)) }
/* The empty view has no transcript. Let the native composer popovers extend past its short scroll area. */
.ui-chat-composition [data-conversation-scroll] { overflow:visible }
@media(max-width:767px) {
  .ui-chat-heading { font-size:21px; line-height:29px; margin-bottom:14px }
  .ui-chat-composition { width:100% }
}
@media(max-height:430px) { .ui-chat-heading { display:none } .ui-chat-landing { justify-content:flex-start } }
`
