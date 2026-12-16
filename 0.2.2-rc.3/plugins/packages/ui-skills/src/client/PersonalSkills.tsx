import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react'
import type { PersonalSkill } from '../contract.ts'
import { failureKey, fetchPersonalPreview, fetchPersonalSkills, setPersonalSkillEnabled, uninstallPersonalSkill } from './api.ts'
import type { MarketKey, MarketTranslate } from './locales.ts'
import type { MarketNotice } from './MarketToast.tsx'
import { PreviewDialog } from './PreviewDialog.tsx'
import { SkillCard, SkillCardSkeletons } from './SkillCard.tsx'
import { SkillMenu } from './SkillMenu.tsx'
import { SkillRemovalDialog } from './SkillRemovalDialog.tsx'

export type PersonalListing = { status: 'pending' }
  | { status: 'ready'; items: PersonalSkill[]; refreshFailed?: true }
  | { status: 'error'; error: MarketKey }
export type PersonalFilter = 'all' | 'enabled' | 'disabled'
export type PersonalSort = 'name' | 'uses' | 'installedAt'
type Target = { item: PersonalSkill; trigger: HTMLButtonElement }

function Details({ item, t }: { item: PersonalSkill; t: MarketTranslate }) {
  const locale = t('dateLocale')
  const parts = [t('useCount', { count: item.uses })]
  if (item.fileCount !== undefined) parts.push(t('fileCount', { count: item.fileCount }))
  if (item.bytes !== undefined) {
    const units = ['B', 'KB', 'MB', 'GB'] as const
    let value = item.bytes
    let unit = 0
    while (unit < units.length - 1 && value >= 1024) { value /= 1024; unit++ }
    const digits = unit === 0 ? 0 : 1
    parts.push(new Intl.NumberFormat(locale, { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(value) + ' ' + units[unit])
  }
  if (item.installedAt !== undefined) {
    const installed = new Date(item.installedAt)
    if (Number.isFinite(installed.getTime())) {
      parts.push(new Intl.DateTimeFormat(locale, { year: 'numeric', month: '2-digit', day: '2-digit' }).format(installed))
    }
  }
  return <span className="dsh-market-personal-details">{parts.join(' · ')}</span>
}

/** Manage skills installed for the current account. */
export function PersonalSkills({ term, filter, sort, listing, setListing, refreshGeneration, t, onNotice }: {
  term: string; filter: PersonalFilter; sort: PersonalSort; listing: PersonalListing
  setListing: Dispatch<SetStateAction<PersonalListing>>
  refreshGeneration: number; t: MarketTranslate; onNotice(notice?: MarketNotice): void
}) {
  const [preview, setPreview] = useState<Target>()
  const [remove, setRemove] = useState<Target & { error?: MarketKey }>()
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set())
  const [reload, setReload] = useState(0)
  const listingRequest = useRef<AbortController>()
  const requests = useRef(new Map<string, AbortController>())

  useEffect(() => {
    const active = requests.current
    return () => {
      for (const request of active.values()) request.abort()
      active.clear()
    }
  }, [])

  useEffect(() => {
    const controller = listingRequest.current = new AbortController()
    void fetchPersonalSkills(controller.signal).then(
      value => { if (!controller.signal.aborted) setListing({ status: 'ready', items: value.items }) },
      error => {
        if (controller.signal.aborted) return
        const message = failureKey(error, 'personalLoadFailed')
        if (message === 'expired' || message === 'forbidden') setListing({ status: 'error', error: message })
        else setListing(current => current.status === 'ready'
          ? { ...current, refreshFailed: true }
          : { status: 'error', error: 'personalLoadFailed' })
      },
    ).finally(() => { if (listingRequest.current === controller) listingRequest.current = undefined })
    return () => controller.abort()
  }, [refreshGeneration, reload, setListing])

  useEffect(() => {
    if (listing.status === 'ready' && listing.refreshFailed) onNotice({ key: 'refreshFailed', error: true })
  }, [listing, onNotice])

  async function change(id: string, enabled: boolean | undefined) {
    if (requests.current.has(id)) return
    const controller = new AbortController()
    requests.current.set(id, controller)
    setPending(new Set(requests.current.keys()))
    onNotice(undefined)
    const uninstall = enabled === undefined
    if (uninstall && remove) setRemove({ ...remove, error: undefined })
    try {
      if (uninstall) await uninstallPersonalSkill(id, controller.signal)
      else await setPersonalSkillEnabled(id, enabled, controller.signal)
      if (controller.signal.aborted) return
      // A refresh started before this write may contain outdated state.
      if (listingRequest.current) {
        listingRequest.current.abort()
        setReload(value => value + 1)
      }
      setListing(current => current.status !== 'ready' ? current : {
        status: 'ready', items: uninstall ? current.items.filter(item => item.id !== id)
          : current.items.map(item => item.id === id ? { ...item, enabled } : item),
      })
      if (uninstall) setRemove(undefined)
      onNotice({ key: uninstall ? 'uninstalled' : enabled ? 'skillEnabled' : 'skillDisabled' })
    } catch (error) {
      if (controller.signal.aborted) return
      if (uninstall && remove) setRemove({ ...remove, error: failureKey(error, 'uninstallFailed') })
      else onNotice({ key: failureKey(error, 'enableFailed'), error: true })
    } finally {
      if (requests.current.get(id) === controller) {
        requests.current.delete(id)
        setPending(new Set(requests.current.keys()))
      }
    }
  }

  if (listing.status === 'pending') return <SkillCardSkeletons label={t('loading')} pendingLabel={t('installing')} personal />
  if (listing.status === 'error') return <p className="dsh-market-empty dsh-market-load-error" role="alert">{t(listing.error)}</p>
  const locale = t('dateLocale')
  const items = listing.items.filter(item => (filter === 'all' || item.enabled === (filter === 'enabled'))
    && (!term || item.name.toLocaleLowerCase().includes(term) || item.description.toLocaleLowerCase().includes(term)))
    .sort((first, second) => {
      const order = sort === 'name' ? 0 : (second[sort] ?? -1) - (first[sort] ?? -1)
      return order || first.name.localeCompare(second.name, locale)
    })
  return <>
    {items.length === 0 ? <p className="dsh-market-empty" role="status">{t(term || filter !== 'all' ? 'noResults' : 'personalEmpty')}</p>
      : <ul className="dsh-market-column dsh-market-list">{items.map(item => {
        const busy = pending.has(item.id)
        return <SkillCard key={item.id} name={item.name} description={item.description} iconId={item.hasIcon ? item.skillId : undefined}
          onPreview={trigger => setPreview({ item, trigger })}
          action={<button className="dsh-market-switch" type="button" role="switch" aria-label={t('skillSwitch', { name: item.name })}
            aria-checked={item.enabled} aria-busy={busy} disabled={busy} onClick={() => { void change(item.id, !item.enabled) }}>
            <span />
          </button>}
          metrics={<>
            <Details item={item} t={t} />
            <SkillMenu name={item.name} t={t} busy={busy}
              onPreview={trigger => setPreview({ item, trigger })} remove={{ label: t('uninstall'), run: trigger => setRemove({ item, trigger }) }} />
          </>} />
      })}</ul>}
    {preview && <PreviewDialog key={preview.item.id} {...preview} t={t} load={fetchPersonalPreview} onClose={() => setPreview(undefined)} />}
    {remove && <SkillRemovalDialog trigger={remove.trigger} title={t('confirmUninstall', { name: remove.item.name })}
      error={remove.error && t(remove.error)} detail={t('uninstallDetail')} confirm={t(pending.has(remove.item.id) ? 'uninstalling' : 'uninstall')} busy={pending.has(remove.item.id)} t={t}
      onClose={() => setRemove(undefined)} onConfirm={() => { void change(remove.item.id, undefined) }} />}
  </>
}
