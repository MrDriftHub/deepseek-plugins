import { SkillCard, SkillCardSkeletons } from '../../components/SkillCard.tsx'
import { SkillMenu } from '../../components/SkillMenu.tsx'
import { PreviewDialog } from '../../dialogs/PreviewDialog.tsx'
import { SkillRemovalDialog } from '../../dialogs/SkillRemovalDialog.tsx'
import type { MarketTranslate } from '../../i18n/messages.ts'
import { UploadDialog } from '../../dialogs/UploadDialog.tsx'
import type { Marketplace } from './useMarketplace.ts'

interface MarketplaceProps {
  market: Marketplace
  t: MarketTranslate
  search: string
}

export function MarketplacePage({ market, t, search }: MarketplaceProps) {
  const { listing, install, installing, setPreview, canPublish, setRemove } = market
  const term = search.trim().toLocaleLowerCase()
  const locale = t('dateLocale')
  const items = listing.status === 'ready' ? listing.value.items.filter(item => !term
    || item.name.toLocaleLowerCase().includes(term) || item.description.toLocaleLowerCase().includes(term))
    .sort((first, second) => first.name.localeCompare(second.name, locale)) : []

  if (listing.status === 'pending') return <SkillCardSkeletons label={t('loading')} pendingLabel={t('installing')} />
  if (listing.status === 'error') return <p className="dsh-market-empty dsh-market-load-error" role="alert">{t(listing.error)}</p>
  if (!items.length) return <p className="dsh-market-empty" role="status">{t(term ? 'noResults' : 'empty')}</p>
  return <ul className="dsh-market-column dsh-market-list">{items.map(item => {
    const busy = installing.has(item.id)
    return <SkillCard key={item.id} name={item.name} description={item.description} iconId={item.hasIcon ? item.id : undefined}
      onPreview={trigger => setPreview({ item, trigger })} metrics={<>
        <span>{t('installCount', { count: item.downloads })}</span>
        <SkillMenu name={item.name} busy={busy} t={t} onPreview={trigger => setPreview({ item, trigger })}
          remove={canPublish && item.canDelete === true ? { label: t('delete'), run: trigger => setRemove({ item, trigger }) } : undefined} />
      </>}
      action={listing.value.access.canInstall && <button type="button" className="dsh-market-button dsh-market-card-install" aria-label={t('installSkill', { name: item.name })}
        data-pending-label={t('installing')} aria-busy={busy} disabled={busy} onClick={() => { void install(item.id) }}>
        <span>{t(busy ? 'installing' : 'install')}</span>
      </button>} />
  })}</ul>
}

export function MarketplaceDialogs({ market, t, onPublished }: {
  market: Marketplace; t: MarketTranslate; onPublished(): void
}) {
  const { preview, listing, setPreview, remove, setRemove, removing, deletePublication, upload, canPublish, setUpload } = market
  return <>
    {preview && listing.status === 'ready' && <PreviewDialog key={preview.item.id} item={preview.item} trigger={preview.trigger} t={t} onClose={() => setPreview(undefined)} />}
    {remove && <SkillRemovalDialog trigger={remove.trigger} title={t('confirmDelete', { name: remove.item.name })}
      error={remove.error && t(remove.error)} detail={t('deleteDetail')} confirm={t(removing ? 'deleting' : 'delete')} busy={removing}
      t={t} onClose={() => setRemove(undefined)} onConfirm={() => { void deletePublication() }} />}
    {upload && canPublish && <UploadDialog trigger={upload} t={t} onClose={() => setUpload(undefined)} onPublished={() => {
      market.published()
      onPublished()
    }} />}
  </>
}
