/** Package-local contracts replacing the retired configuration protocol. */
export type Json = null | boolean | number | string | Json[] | { [key: string]: Json }
export type Values = { [key: string]: Json }

export class ConfigurationError extends Error {
  readonly code: string
  constructor(code: string) {
    const safe = /^[A-Z][A-Z0-9_]{0,95}$/.test(code) ? code : 'CONFIGURATION_FAILED'
    super(safe)
    this.code = safe
    this.name = 'ConfigurationError'
  }
}

export function object(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function values(value: unknown): Values {
  const visit = (item: unknown, depth: number): Json => {
    if (depth > 24) throw new ConfigurationError('CONFIGURATION_INVALID')
    if (item === null || typeof item === 'string' || typeof item === 'boolean' || (typeof item === 'number' && Number.isFinite(item))) return item
    if (Array.isArray(item)) return item.map(child => visit(child, depth + 1))
    if (!object(item) || Object.getPrototypeOf(item) !== Object.prototype) throw new ConfigurationError('CONFIGURATION_INVALID')
    return Object.fromEntries(Object.entries(item).map(([key, child]) => {
      if (['__proto__', 'constructor', 'prototype'].includes(key)) throw new ConfigurationError('CONFIGURATION_INVALID')
      return [key, visit(child, depth + 1)]
    }))
  }
  if (!object(value)) throw new ConfigurationError('CONFIGURATION_INVALID')
  return visit(value, 0) as Values
}

export function credentialReference(value: unknown): string {
  if (typeof value !== 'string' || !/^[A-Z_][A-Z0-9_]{0,127}$/.test(value)) throw new ConfigurationError('CREDENTIAL_REFERENCE_INVALID')
  return value
}

export interface SecretReader { resolveSecret(reference: string): Promise<string | undefined> }

export interface FormValues { [key: string]: unknown }
export interface ConfigurationFormSupplier {
  label?: string
  selected: string
  options: readonly { id: string; title: string }[]
  select(id: string, modelId?: string): void
}
export interface ConfigurationFormContext {
  values: FormValues
  draft?: FormValues
  hasPageHeading?: boolean
  presentation?: 'setup' | 'settings'
  disabled: boolean
  changed(): void
  request?(action: string, input: unknown): Promise<Record<string, unknown>>
  onBusyChange?(busy: boolean): void
  onSupplierChange?(supplier: ConfigurationFormSupplier | undefined): void
}
export interface MountedConfigurationForm {
  read(): FormValues
  readDraft?(): FormValues
  flush?(): Promise<void>
  setDisabled(disabled: boolean): void
  dispose(): void
}
export type MountConfigurationForm = (container: HTMLElement, context: ConfigurationFormContext) => MountedConfigurationForm

