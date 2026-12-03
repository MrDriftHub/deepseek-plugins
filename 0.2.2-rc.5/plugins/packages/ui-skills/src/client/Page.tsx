/** Browse published skill packages and install into the signed-in account. */
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import { publishAllowed, type MarketListing, type MarketSkill } from '../contract.ts'
import { fetchMarket, failureKey, installSkill, removePublicSkill } from './api.ts'
import type { MarketKey, NS } from './locales.ts'
import { MarketToast, useMarketToast } from './MarketToast.tsx'
import { PersonalSkills, type PersonalFilter, type PersonalListing, type PersonalSort } from './PersonalSkills.tsx'
import { PreviewDialog } from './PreviewDialog.tsx'
import { SkillCard, SkillCardSkeletons } from './SkillCard.tsx'
import { SkillMenu } from './SkillMenu.tsx'
import { SkillRemovalDialog } from './SkillRemovalDialog.tsx'
import { UploadDialog } from './UploadDialog.tsx'
import css from './page.css?inline'

const PATHS = {
  search: 'M13 13l4 4M14.5 8.5a6 6 0 1 1-12 0 6 6 0 0 1 12 0Z',
  upload: 'M10 12V3m-3 3 3-3 3 3M4 10v6.5h12V10',
  chevron: 'm5 8 5 5 5-5',
  shop: 'M3.5 8.5V17h13V8.5M2 8.5 4.5 3h11L18 8.5m-16 0c1.7 2 3.7 2 5.3 0 1.8 2 3.6 2 5.4 0 1.6 2 3.6 2 5.3 0M8 17v-4h4v4',
} as const
const VIEWS = ['store', 'personal'] as const
type View = typeof VIEWS[number]
const DOWNLOAD_FILTERS = [[0, 'filterAll'], [100, 'filter100'], [200, 'filter200']] as const
type DownloadFilter = typeof DOWNLOAD_FILTERS[number][0]
const PERSONAL_FILTERS = [['all', 'filterAll'], ['enabled', 'filterEnabled'], ['disabled', 'filterDisabled']] as const
const STORE_SORTS = [['name', 'sortName'], ['downloads', 'sortDownloads']] as const
type StoreSort = typeof STORE_SORTS[number][0]
const PERSONAL_SORTS = [['name', 'sortName'], ['uses', 'sortUses'], ['installedAt', 'sortInstalled']] as const

function Icon({ kind, size = 16 }: { kind: keyof typeof PATHS; size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={PATHS[kind]} /></svg>
}

/**
 * Render the store's icon at the sidebar-provided dimensions.
 * @param props Sidebar icon sizing.
 * @returns A decorative storefront glyph.
 */
export function ShopIcon({ size }: { size: number }) {
  return <Icon kind="shop" size={size} />
}

interface CardTarget { item: MarketSkill; trigger: HTMLButtonElement }
type ListingState = { status: 'pending' }
  | { status: 'ready'; value: MarketListing; refreshError?: MarketKey }
  | { status: 'error'; error: MarketKey }

type PageProps = PropsRuntime<'main'> & PropsLocale<typeof NS>

/**
 * Render the skill store in the main workspace panel.
 * @param props Product locale and main-slot runtime props.
 * @returns The cards, search and upload/installation interactions.
 */
export function MarketPage({ t }: PageProps) {
  const [view, setView] = useState<View>('store')
  const [personalVisits, setPersonalVisits] = useState(0)
  const tabsId = useId()
  const tabList = useRef<HTMLDivElement>(null)
  const [listing, setListing] = useState<ListingState>({ status: 'pending' })
  const [reload, setReload] = useState(0)
  const [search, setSearch] = useState<Record<View, string>>({ store: '', personal: '' })
  const [downloadFilter, setDownloadFilter] = useState<DownloadFilter>(0)
  const [storeSort, setStoreSort] = useState<StoreSort>('name')
  const [personalListing, setPersonalListing] = useState<PersonalListing>({ status: 'pending' })
  const [personalFilter, setPersonalFilter] = useState<PersonalFilter>('all')
  const [personalSort, setPersonalSort] = useState<PersonalSort>('name')
  const [installGeneration, setInstallGeneration] = useState(0)
  const [upload, setUpload] = useState<HTMLButtonElement>()
  const [installing, setInstalling] = useState<ReadonlySet<string>>(new Set())
  const requests = useRef(new Map<string, AbortController>())
  const catalogRequest = useRef<AbortController>()
  const [preview, setPreview] = useState<CardTarget>()
  const [remove, setRemove] = useState<CardTarget>()
  const [removing, setRemoving] = useState(false)
  const [notice, setNotice] = useMarketToast()

  function selectView(next: View) {
    setView(next)
    if (view !== 'personal' && next === 'personal') setPersonalVisits(value => value + 1)
  }

  function navigateTabs(event: KeyboardEvent<HTMLDivElement>) {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
    const next = event.key === 'Home' ? 'store' : event.key === 'End' ? 'personal' : view === 'store' ? 'personal' : 'store'
    event.preventDefault()
    selectView(next)
    tabList.current?.querySelector<HTMLButtonElement>(`[data-view="${next}"]`)?.focus()
  }

  useEffect(() => {
    const pending = requests.current
    return () => {
      for (const controller of pending.values()) controller.abort()
      pending.clear()
    }
  }, [])

  useEffect(() => {
    const controller = catalogRequest.current = new AbortController()
    void fetchMarket(controller.signal).then(
      value => { if (!controller.signal.aborted) setListing({ status: 'ready', value }) },
      error => {
        if (controller.signal.aborted) return
        const message = failureKey(error, 'loadFailed')
        if (message === 'expired' || message === 'forbidden') {
          setListing({ status: 'error', error: message })
          return
        }
        setListing(current => current.status === 'ready'
          ? { ...current, refreshError: 'refreshFailed' }
          : { status: 'error', error: 'loadFailed' })
      },
    ).finally(() => { if (catalogRequest.current === controller) catalogRequest.current = undefined })
    return () => controller.abort()
  }, [reload])

  useEffect(() => {
    if (listing.status === 'ready' && listing.refreshError) setNotice({ key: listing.refreshError, error: true })
  }, [listing, setNotice])

  function refresh(key: MarketKey): void {
    setNotice({ key })
    setReload(revision => revision + 1)
  }

  const term = search.store.trim().toLocaleLowerCase()
  const locale = t('dateLocale')
  const items = listing.status === 'ready' ? listing.value.items.filter(item => item.downloads >= downloadFilter && (!term
    || item.name.toLocaleLowerCase().includes(term) || item.description.toLocaleLowerCase().includes(term)))
    .sort((first, second) => (storeSort === 'downloads' ? second.downloads - first.downloads : 0)
      || first.name.localeCompare(second.name, locale)) : []
  const personalCount = personalListing.status === 'ready' ? personalListing.items.length : undefined
  const enabledCount = personalListing.status === 'ready' ? personalListing.items.filter(item => item.enabled).length : undefined
  const personalCounts = {
    all: personalCount, enabled: enabledCount,
    disabled: personalCount === undefined || enabledCount === undefined ? undefined : personalCount - enabledCount,
  }
  const canPublish = listing.status === 'ready' && publishAllowed(listing.value.access)
  async function install(id: string): Promise<void> {
    if (requests.current.has(id)) return
    const controller = new AbortController()
    requests.current.set(id, controller)
    setInstalling(new Set(requests.current.keys()))
    setNotice(undefined)
    try {
      await installSkill(id, controller.signal)
      if (!controller.signal.aborted) {
        refresh('installed')
        setInstallGeneration(value => value + 1)
      }
    } catch (failure) {
      if (!controller.signal.aborted) setNotice({ key: failureKey(failure, 'installFailed'), error: true })
    } finally {
      if (requests.current.get(id) === controller) {
        requests.current.delete(id)
        setInstalling(new Set(requests.current.keys()))
      }
    }
  }

  async function deletePublication(): Promise<void> {
    if (!remove || remove.item.canDelete !== true || requests.current.has(remove.item.id)) return
    const { id } = remove.item
    const controller = new AbortController()
    requests.current.set(id, controller)
    setRemoving(true)
    setNotice(undefined)
    try {
      await removePublicSkill(id, controller.signal)
      if (controller.signal.aborted) return
      catalogRequest.current?.abort()
      setListing(current => current.status === 'ready'
        ? { status: 'ready', value: { ...current.value, items: current.value.items.filter(item => item.id !== id) } }
        : current)
      setRemove(undefined)
      refresh('deleted')
    } catch (error) {
      if (controller.signal.aborted) return
      const key = failureKey(error, 'deleteFailed')
      setNotice({ key, error: true })
      if (key === 'missing') {
        setRemove(undefined)
        setReload(value => value + 1)
      }
    } finally {
      if (requests.current.get(id) === controller) {
        requests.current.delete(id)
        setRemoving(false)
      }
    }
  }

  return <section className="dsh-market" aria-label={t('title')} data-skill-marketplace="">
    <style>{css}</style>
    <header className="dsh-market-toolbar" data-window-drag>
      <div className="dsh-market-column dsh-market-heading">
        <h1>{t('title')}</h1>
        <div ref={tabList} className="dsh-market-tabs" role="tablist" aria-label={t('title')} onKeyDown={navigateTabs}>
          {VIEWS.map(key => <button key={key} type="button" role="tab" id={tabsId + '-tab-' + key}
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
          {view === 'store' ? <label className="dsh-market-sort dsh-market-download-filter">
            <span className="dsh-market-filter-label">{t('filterDownloads')}</span>
            <select aria-label={t('filterDownloads')} value={downloadFilter} onChange={event => {
              const next = DOWNLOAD_FILTERS.find(([value]) => value === Number(event.currentTarget.value))?.[0]
              if (next !== undefined) setDownloadFilter(next)
            }}>
              {DOWNLOAD_FILTERS.map(([value, key]) => <option key={value} value={value}>{t(key)}</option>)}
            </select>
            <Icon kind="chevron" size={14} />
          </label> : <div className="dsh-market-filters" role="group" aria-label={t('filterStatus')}>
            {PERSONAL_FILTERS.map(([key, label]) => <button key={key} type="button" className="dsh-market-filter"
              aria-pressed={personalFilter === key} onClick={() => setPersonalFilter(key)}>
              {t(label)}{personalCounts[key] !== undefined && <> <span className="dsh-market-filter-count">{personalCounts[key]}</span></>}
            </button>)}
          </div>}
        </div>
        <div className="dsh-market-toolbar-right">
          <label className="dsh-market-sort">
            <span className="dsh-market-filter-label">{t('sort')}</span>
            <select aria-label={t('sort')} value={view === 'store' ? storeSort : personalSort} onChange={event => {
              const value = event.currentTarget.value
              if (view === 'store') {
                const next = STORE_SORTS.find(([key]) => key === value)?.[0]
                if (next !== undefined) setStoreSort(next)
              } else {
                const next = PERSONAL_SORTS.find(([key]) => key === value)?.[0]
                if (next !== undefined) setPersonalSort(next)
              }
            }}>
              {(view === 'store' ? STORE_SORTS : PERSONAL_SORTS).map(([value, key]) => <option key={value} value={value}>{t(key)}</option>)}
            </select>
            <Icon kind="chevron" size={14} />
          </label>
          {view === 'store' && canPublish && <button type="button" className="dsh-market-button dsh-market-upload-button" aria-label={t('uploadSkill')}
            onClick={event => setUpload(event.currentTarget)}><Icon kind="upload" />{t('upload')}</button>}
        </div>
      </div>
    </header>
    <div className="dsh-market-scroll" role="tabpanel" hidden={view !== 'store'} aria-busy={listing.status === 'pending'}
      id={tabsId + '-panel-store'} aria-labelledby={tabsId + '-tab-store'}>
      {listing.status === 'pending' ? <SkillCardSkeletons label={t('loading')} pendingLabel={t('installing')} />
        : listing.status === 'error' ? <p className="dsh-market-empty dsh-market-load-error" role="alert">{t(listing.error)}</p>
        : items.length === 0 ? <p className="dsh-market-empty" role="status">{t(term || downloadFilter > 0 ? 'noResults' : 'empty')}</p>
        : <ul className="dsh-market-column dsh-market-list">{items.map(item => {
          const busy = installing.has(item.id)
          return <SkillCard key={item.id} name={item.name} description={item.description} iconId={item.hasIcon ? item.id : undefined}
            onPreview={trigger => setPreview({ item, trigger })} metrics={<>
              <span>{t('installCount', { count: item.downloads })}</span>
              <SkillMenu name={item.name} busy={busy} t={t} onPreview={trigger => setPreview({ item, trigger })}
                remove={item.canDelete === true ? { label: t('delete'), run: trigger => setRemove({ item, trigger }) } : undefined} />
            </>}
            action={<button type="button" className="dsh-market-button dsh-market-card-install" aria-label={t('installSkill', { name: item.name })}
              data-pending-label={t('installing')} aria-busy={busy} disabled={busy} onClick={() => { void install(item.id) }}>
              <span>{t(busy ? 'installing' : 'install')}</span>
            </button>} />
        })}</ul>}
    </div>
    <div className="dsh-market-scroll" role="tabpanel" hidden={view !== 'personal'} aria-busy={personalListing.status === 'pending'}
      id={tabsId + '-panel-personal'} aria-labelledby={tabsId + '-tab-personal'}>
      {personalVisits > 0 && <PersonalSkills term={search.personal.trim().toLocaleLowerCase()}
        listing={personalListing} setListing={setPersonalListing} filter={personalFilter} sort={personalSort} refreshGeneration={personalVisits + installGeneration}
        t={t} onNotice={setNotice} />}
    </div>
    <MarketToast notice={notice} t={t} />
    {preview && listing.status === 'ready' && <PreviewDialog key={preview.item.id} item={preview.item} trigger={preview.trigger} t={t} onClose={() => setPreview(undefined)} />}
    {remove && <SkillRemovalDialog trigger={remove.trigger} title={t('confirmDelete', { name: remove.item.name })}
      detail={t('deleteDetail')} confirm={t(removing ? 'deleting' : 'delete')} busy={removing}
      t={t} onClose={() => setRemove(undefined)} onConfirm={() => { void deletePublication() }} />}
    {upload && canPublish && <UploadDialog trigger={upload} t={t} onClose={() => setUpload(undefined)} onPublished={() => {
      setUpload(undefined)
      setSearch(current => ({ ...current, store: '' }))
      refresh('published')
    }} />}
  </section>
}
