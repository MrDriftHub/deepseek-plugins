import { createElement, useState } from 'react'
import { IconEditOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import type { Translate } from '../locales/messages'
import type { ModelOptionsFace } from '../state/models'
import { usePermissionValue, type PermissionHandle } from '../state/permission'
import { SettingsNav } from '../components/SettingsNav'
import { SystemPromptPage } from './system/SystemPromptPage'
import { OptimizationPage } from './optimization/OptimizationPage'

export function Launcher() {
  return <IconEditOutlineRegular size={16} />
}

export const promptTabs = ['system', 'optimization'] as const

interface PageProps {
  t: Translate; models: ModelOptionsFace; permission: PermissionHandle
  tabs: Array<typeof promptTabs[number]>
}

export function PromptPage(props: PageProps) {
  const enabled = usePermissionValue(props.permission, 'use')
  if (!enabled || !props.tabs.length) return null
  return createElement(Content, { ...props, key: props.tabs.join() })
}

function Content({ t, models, tabs }: PageProps) {
  const [tab, setTab] = useState(tabs[0])
  const [opened, setOpened] = useState(tab === 'optimization')
  return <main className="prompt-page">
    <h1>{t('settings.nav')}</h1>
    <SettingsNav horizontal label={t('settings.nav')} items={tabs} name={t} value={tab}
      select={key => { setTab(key); if (key === 'optimization') setOpened(true) }} />
    {tabs.includes('system') && <section className="prompt-settings-layout" role="tabpanel" id="prompt-panel-system" hidden={tab !== 'system'} aria-labelledby="prompt-tab-system">
      <SystemPromptPage t={t} />
    </section>}
    {tabs.includes('optimization') && <section className="prompt-settings-layout" role="tabpanel" id="prompt-panel-optimization" hidden={tab !== 'optimization'} aria-labelledby="prompt-tab-optimization">
      {opened && <OptimizationPage t={t} models={models} />}
    </section>}
  </main>
}
