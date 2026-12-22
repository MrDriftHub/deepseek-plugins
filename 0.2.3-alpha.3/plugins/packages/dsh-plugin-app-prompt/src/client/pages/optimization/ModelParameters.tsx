import { useSyncExternalStore } from 'react'
import type { ModelOptionsFace, ModelOption } from '../../state/models'
import { Picker } from '../../components/Picker'
import { NumericField, type Options } from './NumericField'

function key({provider, model}: Pick<ModelOption, 'provider' | 'model'>) {
  return provider && model ? JSON.stringify([provider, model]) : ''
}

export function ModelParameters({ models, options }: { models: ModelOptionsFace; options: Options }) {
  const { value, change, t } = options
  const catalog = useSyncExternalStore(models.subscribe, models.getSnapshot, models.getSnapshot)
  const loading = catalog.status === 'idle' || catalog.status === 'loading'
  const selected = catalog.options.find(item => key(item) === key(value))
  return <>
    <section><h2>{t('settings.modelSelection')}</h2>
      <div className="prompt-row"><label htmlFor="prompt-model">{t('settings.model')}</label>
        <Picker id="prompt-model" ariaLabel={t('settings.model')} value={key(value)} disabled={loading}
          fallbackLabel={loading ? t('settings.modelLoading') : t('settings.modelUnavailable', { model: value.model })}
          options={[{value: '', label: loading ? t('settings.modelLoading') : t('settings.followDefault')},
            ...catalog.options.map(item => ({ value: key(item), label: item.name }))]}
          onChange={next => {
            const item = catalog.options.find(option => key(option) === next)
            change({ provider: item?.provider ?? '', model: item?.model ?? '', reasoningEffort: '' })
          }} />
      </div>
      {catalog.status === 'error' && <small role="alert">{t('settings.modelLoadFailed')}</small>}
      {catalog.status === 'partial' && <small role="status">{t('settings.modelPartial')}</small>}
      <div className="prompt-row"><label htmlFor="prompt-effort">{t('settings.reasoningEffort')}</label>
        <Picker id="prompt-effort" ariaLabel={t('settings.reasoningEffort')} value={value.reasoningEffort}
          disabled={!selected?.efforts.length} fallbackLabel={value.reasoningEffort}
          options={[{value: '', label: t('settings.effortDefault')},
            ...(selected?.efforts ?? []).map(effort => ({value: effort.id, label: effort.name}))]}
          onChange={reasoningEffort => change({reasoningEffort})} />
      </div>
    </section>
    <section><h2>{t('settings.generation')}</h2>
      <NumericField options={options} name="maxOutputTokens" unit="Token" />
      <NumericField options={options} name="temperature" />
      <NumericField options={options} name="timeoutMs" unit={t('settings.ms')} />
    </section>
  </>
}
