import { Icon } from '../../shared/Controls'
import type { Translate } from '../../shared/locales'

export function QuestionNavigation({ t, index, total, back, go }: {
  t: Translate; index: number; total?: number; back(): void; go(index: number): void
}) {
  return <div className="re-step">
    <button className="re-view" onClick={back}><Icon name="back" />{t('back')}</button>
    {total != null && <>
      <span aria-live="polite">{index + 1} / {total}</span>
      <button disabled={!index} onClick={() => go(index - 1)}><Icon name="previous" />{t('prevQuestion')}</button>
      <button disabled={index + 1 >= total} onClick={() => go(index + 1)}>{t('nextQuestion')}<Icon name="next" /></button>
    </>}
  </div>
}
