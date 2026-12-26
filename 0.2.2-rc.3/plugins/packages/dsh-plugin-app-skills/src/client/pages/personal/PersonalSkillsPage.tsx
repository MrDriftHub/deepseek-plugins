import type { PersonalSkill } from '../../../contracts/market.ts'
import { fetchPersonalPreview } from '../../api/personal.ts'
import { SkillCard, SkillCardSkeletons } from '../../components/SkillCard.tsx'
import { SkillMenu } from '../../components/SkillMenu.tsx'
import { PreviewDialog } from '../../dialogs/PreviewDialog.tsx'
import { SkillRemovalDialog } from '../../dialogs/SkillRemovalDialog.tsx'
import type { MarketTranslate } from '../../i18n/messages.ts'
import type { PersonalSkills } from './usePersonalSkills.ts'

export type PersonalFilter = 'all' | 'enabled' | 'disabled'
export type PersonalSort = 'name' | 'uses' | 'installedAt'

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
export function PersonalSkillsPage({ term, filter, sort, personal, t }: {
  term: string; filter: PersonalFilter; sort: PersonalSort; personal: PersonalSkills; t: MarketTranslate
}) {
  const { listing, preview, setPreview, pending, remove, setRemove, change } = personal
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
