import type { Translate } from '../locales/messages'

export function FormActions({ t, busy, changed, reset, cancel, save }: {
  t: Translate; busy: boolean; changed: boolean; reset?: () => void; cancel?: () => void; save: () => void
}) {
  return <footer className="prompt-actions">
    {cancel && <button type="button" disabled={busy || !changed} onClick={cancel}>{t('settings.cancel')}</button>}
    {!cancel && <button type="button" disabled={busy || !reset} onClick={reset}>{t('settings.reset')}</button>}
    <button type="button" className="prompt-save" disabled={busy || !changed} onClick={save}>
      {t(busy ? 'settings.saving' : 'settings.save')}
    </button>
  </footer>
}

export function LoadState({ error, retry, t }: { error: string; retry: () => void; t: Translate }) {
  return error ? <div className="prompt-error" role="alert">{error}
    <button type="button" onClick={retry}>{t('settings.retry')}</button></div>
    : <div role="status" aria-busy="true" className="prompt-skeleton" aria-label={t('settings.loading')}>
      <span /><span /><span />
    </div>
}
