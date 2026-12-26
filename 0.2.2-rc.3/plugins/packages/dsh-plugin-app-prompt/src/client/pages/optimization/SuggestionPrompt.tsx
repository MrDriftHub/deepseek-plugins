import { PromptEditor } from '../../components/PromptEditor'
import type { Options } from './NumericField'

export function SuggestionPrompt({ options, example, busy }: { options: Options; example: string; busy: boolean }) {
  const { t, value, change } = options
  return <PromptEditor t={t} label={t('settings.suggestPrompt')} value={value.suggestPrompt} disabled={busy}
    max={32000} example={example} hint={t('settings.emptyUsesDefault')}
    change={suggestPrompt => change({ suggestPrompt })} />
}
