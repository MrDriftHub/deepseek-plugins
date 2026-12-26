import { useId, useRef, useState, type KeyboardEvent } from 'react'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import { MarketSelect } from '../components/MarketSelect.tsx'
import { useMarketToast } from '../components/MarketToast.tsx'
import { Icon } from '../components/SkillIcons.tsx'
import type { NS } from '../i18n/messages.ts'
import { css } from '../styles/index.ts'
import { MarketplacePage, MarketplaceDialogs } from './marketplace/MarketplacePage.tsx'
import { useMarketplace } from './marketplace/useMarketplace.ts'
import { PersonalSkillsPage, type PersonalFilter, type PersonalSort } from './personal/PersonalSkillsPage.tsx'
import { usePersonalSkills } from './personal/usePersonalSkills.ts'

export const VIEWS = ['store', 'personal'] as const
type View = typeof VIEWS[number]
const PERSONAL_FILTERS = [['all', 'filterAll'], ['enabled', 'filterEnabled'], ['disabled', 'filterDisabled']] as const
const PERSONAL_SORTS = [['name', 'sortName'], ['uses', 'sortUses'], ['installedAt', 'sortInstalled']] as const

type PageProps = PropsRuntime<'main'> & PropsLocale<typeof NS> & { views: View[] }

export function SkillsPage(props: PageProps) {
  return <SkillsContent key={props.views.join()} {...props} />
}

function SkillsContent({ t, views }: PageProps) {
  const [view, setView] = useState<View>(views[0])
  const [personalVisits, setPersonalVisits] = useState(views[0] === 'personal' ? 1 : 0)
  const tabsId = useId()
  const tabList = useRef<HTMLDivElement>(null)
  const [search, setSearch] = useState<Record<View, string>>({ store: '', personal: '' })
  const [personalFilter, setPersonalFilter] = useState<PersonalFilter>('all')
  const [personalSort, setPersonalSort] = useState<PersonalSort>('name')
  const [toast, setNotice] = useMarketToast(t)
  const market = useMarketplace(setNotice, views.includes('store'))
  const personal = usePersonalSkills(personalVisits ? personalVisits + market.installGeneration : 0, setNotice)
  const { personalCounts } = personal

  function selectView(next: View) {
    setView(next)
    if (view !== 'personal' && next === 'personal') setPersonalVisits(value => value + 1)
  }

  function navigateTabs(event: KeyboardEvent<HTMLDivElement>) {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
    const next = event.key === 'Home' ? views[0] : event.key === 'End' ? views[views.length - 1]
      : views.find(key => key !== view) ?? view
    event.preventDefault()
    selectView(next)
    tabList.current?.querySelector<HTMLButtonElement>(`[data-view="${next}"]`)?.focus()
  }

  return <section className="dsh-market" aria-label={t('title')} data-skill-marketplace="">
    <style>{css}</style>
    <header className="dsh-market-toolbar" data-window-drag>
      <div className="dsh-market-column dsh-market-heading">
        <h1>{t('title')}</h1>
        <div ref={tabList} className="dsh-market-tabs" role="tablist" aria-label={t('title')} onKeyDown={navigateTabs}>
          {views.map(key => <button key={key} type="button" role="tab" id={tabsId + '-tab-' + key}
            aria-selected={view === key} aria-controls={tabsId + '-panel-' + key} tabIndex={view === key ? 0 : -1}
            data-view={key} onClick={() => selectView(key)}>{t(key === 'store' ? 'storeTab' : 'personalTab')}</button>)}
        </div>
      </div>
      <div className="dsh-market-column dsh-market-toolbar-actions">
        <div className="dsh-market-toolbar-left">
          <label className="dsh-market-search">
            <input type="search" aria-label={t('search')} placeholder={t('search')} value={search[view]}
              onChange={event => {
                const value = event.currentTarget.value
                setSearch(current => ({ ...current, [view]: value }))
              }} />
            <Icon kind="search" />
          </label>
          {view === 'personal' && <div className="dsh-market-filters" role="group" aria-label={t('filterStatus')}>
            {PERSONAL_FILTERS.map(([key, label]) => <button key={key} type="button" className="dsh-market-filter"
              aria-pressed={personalFilter === key} onClick={() => setPersonalFilter(key)}>
              {t(label)}{personalCounts[key] !== undefined && <> <span className="dsh-market-filter-count">{personalCounts[key]}</span></>}
            </button>)}
          </div>}
        </div>
        <div className="dsh-market-toolbar-right">
          {view === 'personal' && <MarketSelect<PersonalSort> label={t('sort')} options={PERSONAL_SORTS}
            value={personalSort} onChange={setPersonalSort} t={t} />}
          {view === 'store' && market.canPublish && <button type="button" className="dsh-market-button dsh-market-upload-button" aria-label={t('uploadSkill')}
            onClick={event => market.setUpload(event.currentTarget)}><Icon kind="upload" />{t('upload')}</button>}
        </div>
      </div>
    </header>
    {views.includes('store') && <div className="dsh-market-scroll" role="tabpanel" hidden={view !== 'store'} aria-busy={market.listing.status === 'pending'}
      id={tabsId + '-panel-store'} aria-labelledby={tabsId + '-tab-store'}>
      <MarketplacePage market={market} t={t} search={search.store} />
    </div>}
    {views.includes('personal') && <div className="dsh-market-scroll" role="tabpanel" hidden={view !== 'personal'} aria-busy={personal.listing.status === 'pending'}
      id={tabsId + '-panel-personal'} aria-labelledby={tabsId + '-tab-personal'}>
      {personalVisits > 0 && <PersonalSkillsPage term={search.personal.trim().toLocaleLowerCase()}
        personal={personal} filter={personalFilter} sort={personalSort} t={t} />}
    </div>}
    {toast}
    <MarketplaceDialogs market={market} t={t} onPublished={() => setSearch(current => ({ ...current, store: '' }))} />
  </section>
}
