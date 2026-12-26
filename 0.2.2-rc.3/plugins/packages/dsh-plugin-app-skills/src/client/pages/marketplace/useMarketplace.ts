import { useEffect, useRef, useState } from 'react'
import { publishAllowed, type MarketListing, type MarketSkill } from '../../../contracts/market.ts'
import { fetchMarket, installSkill, removePublicSkill } from '../../api/marketplace.ts'
import { failureKey } from '../../api/request.ts'
import type { MarketNotice } from '../../components/MarketToast.tsx'
import type { MarketKey } from '../../i18n/messages.ts'

interface CardTarget { item: MarketSkill; trigger: HTMLButtonElement }
type ListingState = { status: 'pending' }
  | { status: 'ready'; value: MarketListing; refreshError?: MarketKey }
  | { status: 'error'; error: MarketKey }

export function useMarketplace(setNotice: (notice?: MarketNotice) => void, enabled: boolean) {
  const [listing, setListing] = useState<ListingState>({ status: 'pending' })
  const [reload, setReload] = useState(0)
  const [installGeneration, setInstallGeneration] = useState(0)
  const [upload, setUpload] = useState<HTMLButtonElement>()
  const [installing, setInstalling] = useState<ReadonlySet<string>>(new Set())
  const requests = useRef(new Map<string, AbortController>())
  const catalogRequest = useRef<AbortController>()
  const [preview, setPreview] = useState<CardTarget>()
  const [remove, setRemove] = useState<CardTarget & { error?: MarketKey }>()
  const [removing, setRemoving] = useState(false)

  useEffect(() => {
    const pending = requests.current
    return () => {
      for (const controller of pending.values()) controller.abort()
      pending.clear()
    }
  }, [])

  useEffect(() => {
    if (!enabled) return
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
  }, [enabled, reload])

  useEffect(() => {
    if (listing.status === 'ready' && listing.refreshError) setNotice({ key: listing.refreshError, error: true })
  }, [listing, setNotice])

  function refresh(key: MarketKey): void {
    setNotice({ key })
    setReload(revision => revision + 1)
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
    setRemove({ ...remove, error: undefined })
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
      if (key !== 'missing') {
        setRemove({ ...remove, error: key })
      } else {
        setNotice({ key, error: true })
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

  return {
    listing, canPublish, install, installing, installGeneration,
    preview, setPreview, remove, setRemove, removing, deletePublication, upload, setUpload,
    published() {
      setUpload(undefined)
      refresh('published')
    },
  }
}

export type Marketplace = ReturnType<typeof useMarketplace>
