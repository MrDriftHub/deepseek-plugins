import { PromptEditor } from '../../components/PromptEditor'
import type { Options } from './NumericField'

export function RewritePrompt({ options, example, busy }: { options: Options; example: string; busy: boolean }) {
  const { t, value, change } = options
  return <PromptEditor t={t} label={t('settings.systemPrompt')} value={value.systemPrompt} disabled={busy}
    max={32000} example={example} hint={t('settings.emptyUsesDefault')}
    change={systemPrompt => change({ systemPrompt })} />
}
