import type { ChangeEvent } from 'react'
import { limits, type Optimization } from '../../../contracts/optimization'
import type { Translate } from '../../locales/messages'

export const inputKeys = ['maxInputChars', 'hoverDelayMs', 'maxSuggestChars', 'historyMessages', 'historyMessageChars'] as const
export const modelKeys = ['maxOutputTokens', 'temperature', 'timeoutMs'] as const
export type NumericKey = typeof inputKeys[number] | typeof modelKeys[number]

export interface Options {
  t: Translate
  value: Optimization
  change: (patch: Partial<Optimization>) => void
  empty: Partial<Record<NumericKey, boolean>>
  number: (key: NumericKey, value: string) => void
}

export function numberError({ value, empty }: Pick<Options, 'value' | 'empty'>, name: NumericKey) {
  const [min, max] = limits[name]
  const n = value[name]
  return empty[name] || !Number.isFinite(n) || n < min || n > max || (name !== 'temperature' && !Number.isInteger(n))
    ? min + ' – ' + max : ''
}

export function NumericField({ options, name, unit }: { options: Options; name: NumericKey; unit?: string }) {
  const { t, value, empty, number } = options
  const [min, max] = limits[name]
  const error = numberError(options, name)
  return <label className="prompt-row">
    <span>{t('settings.' + name)}</span>
    {error && <small className="prompt-error" role="alert">{error}</small>}
    <span className="prompt-number">
      <input id={'prompt-' + name} type="number" required min={min} max={max} step={name === 'temperature' ? 'any' : 1}
        aria-invalid={!!error} aria-label={t('settings.' + name)} value={empty[name] ? '' : value[name]}
        onChange={(event: ChangeEvent<HTMLInputElement>) => number(name, event.currentTarget.value)} />
      {unit && <span>{unit}</span>}
    </span>
  </label>
}
