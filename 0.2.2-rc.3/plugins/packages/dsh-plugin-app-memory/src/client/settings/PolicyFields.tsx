import type { ReactNode } from 'react'
import { routeKey, type ModelInfo } from '../../settings.ts'
import { format, type Draft, type calculate } from './draft'
import { Select } from '../components/Select'
import type { Translate } from '../locale'

type Estimate = ReturnType<typeof calculate>
interface Props {
  t: Translate
  source: ModelInfo
  models: ModelInfo[]
  data: Draft
  estimate: Estimate
  change(patch: Partial<Draft>): void
  select(key: string): void
}

function Row({label, children, error}: {label: string; children: ReactNode; error?: string}) {
  return <div className="mem-row">
    <div>{label}</div>
    <div className="mem-control">{children}</div>
    {error && <small role="alert" className="mem-error">{error}</small>}
  </div>
}

function Field({text, unit, label, change, error, placeholder}: {
  text: string; unit: string; label: string; error?: string; change?(text: string): void; placeholder?: string
}) {
  return <label className="mem-number">
    <input type="text" aria-label={label} aria-invalid={!!error} placeholder={placeholder} readOnly={!change}
      inputMode={unit === '%' ? 'decimal' : 'numeric'} value={text} onChange={e => change?.(e.target.value)}
      onBlur={e => {
        const v = e.currentTarget.value.trim()
        if (unit === 'Token' && /^\d+$/.test(v) && Number.isSafeInteger(+v)) change?.(format(+v))
      }}/>
    <span>{unit}</span>
  </label>
}

export function PolicyFields({t, source, models, data, estimate, change, select}: Props) {
  const {policy, errors, buffer, limit} = estimate
  const routes = models.map(item => ({
    id: routeKey(item),
    text: (item.providerName || item.provider) + ' / ' + item.model,
  }))
  const targets = [{id:'', text:t('same')}, ...routes.filter(entry => entry.id !== routeKey(source))]
  if (data.summary && !targets.some(entry => entry.id === data.summary)) targets.push({id:data.summary, text:t('unavailable')})
  return <>
    <div className="mem-model">
      <div className="mem-model-label"><strong>{t('model')}</strong><small>{t('perModel')}</small></div>
      <Select label={t('model')} options={routes} value={routeKey(source)} change={select}/>
      {errors.model && <small role="alert" className="mem-error">{errors.model}</small>}
    </div>
    <Row label={t('auto')}>
      <button type="button" role="switch" aria-label={t('auto')} aria-checked={data.auto}
        className="mem-switch" onClick={() => change({auto:!data.auto})}><span/></button>
    </Row>
    <Row label={t('threshold')} error={errors.threshold}>
      <Field label={t('threshold')} text={data.threshold} unit="%" change={threshold => change({threshold})} error={errors.threshold}/>
    </Row>
    <Row label={t('buffer')} error={errors.buffer}>
      <Select label={t('bufferMode')} options={[{id:'auto',text:t('automatic')},{id:'manual',text:t('manual')}]}
        value={data.manual?'manual':'auto'} change={v => change({manual:v==='manual',buffer:data.buffer || format(buffer)})}/>
      <Field label={t('buffer')} text={data.manual ? data.buffer : errors.model ? '—' : format(buffer)} unit="Token"
        change={data.manual ? value => change({buffer:value}) : undefined} error={errors.buffer}/>
    </Row>
    <Row label={t('keep')} error={errors.keep}>
      <Select label={t('keepMode')} options={[{id:'ratio',text:t('fraction')},{id:'fixed',text:t('fixed')}]}
        value={data.fixed?'fixed':'ratio'} change={v => change({fixed:v==='fixed', tokens:v==='fixed' && data.tokens==='0' && !errors.keep && !errors.model ? format(estimate.retained) : data.tokens})}/>
      <Field label={t('keep')} text={data.fixed ? data.tokens : data.fraction} unit={data.fixed?'Token':'%'}
        change={value => change(data.fixed ? {tokens:value} : {fraction:value})} error={errors.keep}/>
    </Row>
    <Row label={t('summary')} error={errors.summary}>
      <Select label={t('summary')} options={targets} value={data.summary} invalid={!!errors.summary} change={summary => change({summary})}/>
    </Row>
    {policy.summarizationProvider && policy.summarizationProvider !== source.provider && <small className="mem-transfer">{t('transfer')}</small>}
    <Row label={t('limit')} error={errors.limit}>
      <Field label={t('limit')} text={data.limit} unit="Token" change={value => change({limit:value})} error={errors.limit}
        placeholder={!errors.limit && !errors.model ? format(limit) : ''}/>
    </Row>
    <Row label={t('retry')} error={errors.retry}>
      <Field label={t('retry')} text={data.retry} unit={t('times')} change={retry => change({retry})} error={errors.retry}/>
    </Row>
    <Row label={t('overflow')} error={errors.overflow}>
      <Field label={t('overflow')} text={data.overflow} unit={t('times')} change={overflow => change({overflow})} error={errors.overflow}/>
    </Row>
  </>
}

export function Budget({t, estimate, source}: Pick<Props, 't' | 'estimate' | 'source'>) {
  const {policy, errors, trigger, retained} = estimate
  const ready = !(errors.model || errors.threshold || errors.buffer)
  const stats = [
    [t('window'), source.contextWindow ?? t('unset')],
    [t('output'), source.maxTokens ?? t('unset')],
    [t('trigger'), !policy.auto ? t('off') : ready ? trigger : '—'],
    [t('retained'), !policy.auto ? t('off') : ready && !errors.keep ? retained : '—'],
  ] as const
  const lastNumber = stats.map(([, value]) => typeof value === 'number').lastIndexOf(true)
  return <div className="mem-estimate" aria-live="polite">
    <div className="mem-stats">
      {stats.map(([label, value], i) => <span key={label}>
        {i > 0 && <span aria-hidden="true">/</span>}
        {label} <b>{typeof value === 'number' ? format(value) : value}</b>{i === lastNumber && ' Token'}
      </span>)}
    </div>
    {ready && policy.auto && trigger < Math.floor(source.contextWindow! * policy.thresholdRatio) && <small>{t('capped')}</small>}
  </div>
}
