import { NumericField, type Options } from './NumericField'

export function InputAndSuggestions(options: Options) {
  const { value, change, t } = options
  function toggle(name: 'enhanceOnTab' | 'hoverSuggest' | 'includeHistory') {
    const label = t('settings.' + name)
    return <div className="prompt-row">
      <span>{label}</span>
      <button type="button" className="prompt-switch" role="switch" aria-label={label} aria-checked={value[name]}
        onClick={() => change({ [name]: !value[name] })} />
    </div>
  }
  return <>
    <section><h2>{t('settings.rewrite')}</h2>
      {toggle('enhanceOnTab')}
      <NumericField options={options} name="maxInputChars" unit={t('settings.chars')} />
    </section>
    <section><h2>{t('settings.suggestions')}</h2>
      {toggle('hoverSuggest')}
      {value.hoverSuggest && <NumericField options={options} name="hoverDelayMs" unit={t('settings.ms')} />}
      <NumericField options={options} name="maxSuggestChars" unit={t('settings.words')} />
    </section>
    <section><h2>{t('settings.history')}</h2>
      {toggle('includeHistory')}
      {value.includeHistory && <>
        <NumericField options={options} name="historyMessages" unit={t('settings.items')} />
        <NumericField options={options} name="historyMessageChars" unit={t('settings.chars')} />
      </>}
    </section>
  </>
}
