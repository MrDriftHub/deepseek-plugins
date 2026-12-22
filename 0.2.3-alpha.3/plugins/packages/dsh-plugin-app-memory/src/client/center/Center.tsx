import { useId, useState } from 'react'
import { IconRefreshOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import { CompressionSettings } from '../settings/CompressionSettings'
import type { Translate } from '../locale'

export function Center({ t }: { t: Translate }) {
  const [generation, refresh] = useState(0)
  const tab = useId()
  const panel = useId()
  return (
    <section className="ymc-root" aria-label={t('nav')}>
      <div className="ymc-headline">
        <h1>{t('nav')}</h1>
        <button type="button" title={t('refresh')} aria-label={t('refresh')} onClick={() => refresh(v => v + 1)}>
          <IconRefreshOutlineRegular size={16} />
        </button>
      </div>
      <div className="ymc-tabs" role="tablist" aria-label={t('nav')}>
        <button type="button" role="tab" id={tab} aria-selected="true" aria-controls={panel}>
          {t('compression')}
        </button>
      </div>
      <div className="ymc-settings" role="tabpanel" id={panel} aria-labelledby={tab}>
        <CompressionSettings key={generation} t={t} />
      </div>
    </section>
  )
}
