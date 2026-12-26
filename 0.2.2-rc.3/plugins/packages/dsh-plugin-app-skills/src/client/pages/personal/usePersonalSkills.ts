import { useEffect, useRef, useState } from 'react'
import type { PersonalSkill } from '../../../contracts/market.ts'
import { fetchPersonalSkills, setPersonalSkillEnabled, uninstallPersonalSkill } from '../../api/personal.ts'
import { failureKey } from '../../api/request.ts'
import type { MarketNotice } from '../../components/MarketToast.tsx'
import type { MarketKey } from '../../i18n/messages.ts'

export type PersonalListing = { status: 'pending' }
  | { status: 'ready'; items: PersonalSkill[]; refreshFailed?: true }
  | { status: 'error'; error: MarketKey }
type Target = { item: PersonalSkill; trigger: HTMLButtonElement }

export function usePersonalSkills(refreshGeneration: number, onNotice: (notice?: MarketNotice) => void) {
  const [listing, setListing] = useState<PersonalListing>({ status: 'pending' })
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
    // Wait for the first visit, then keep this view in sync with installations.
    if (!refreshGeneration) return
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
  }, [refreshGeneration, reload])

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

  const personalCount = listing.status === 'ready' ? listing.items.length : undefined
  const enabledCount = listing.status === 'ready' ? listing.items.filter(item => item.enabled).length : undefined
  const personalCounts = {
    all: personalCount, enabled: enabledCount,
    disabled: personalCount === undefined || enabledCount === undefined ? undefined : personalCount - enabledCount,
  }
  return { listing, personalCounts, preview, setPreview, pending, remove, setRemove, change }
}

export type PersonalSkills = ReturnType<typeof usePersonalSkills>
