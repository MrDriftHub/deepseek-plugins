import { useState } from 'react'
import type { Target } from '../../../contracts/system'
import type { Translate } from '../../locales/messages'
import { SettingsNav } from '../../components/SettingsNav'
import { SystemPromptForm } from './SystemPromptForm'

const targets = ['ordinary', 'workspace'] as const
export function SystemPromptPage({ t }: { t: Translate }) {
  const [target, setTarget] = useState<Target>('ordinary')
  const [opened, setOpened] = useState(false)
  return <>
    <SettingsNav label={t('system')} items={targets} value={target} name={t}
      select={key => { setTarget(key); if (key === 'workspace') setOpened(true) }} />
    {targets.map(key => <div key={key} role="tabpanel" hidden={target !== key} className="prompt-content"
      id={'prompt-panel-' + key} aria-labelledby={'prompt-tab-' + key}>
      {(key === 'ordinary' || opened) && <SystemPromptForm target={key} t={t} />}
    </div>)}
  </>
}
