import { Center } from './Center'
import style from './center.css?inline'
import { createElement, type ComponentType } from 'react'
import { MemoryIcon } from './MemorySettings'
import { zh, en, type Translate } from './locale'

type Dispose = () => void
interface Client {
  slots: {
    inject(slot: string, setup: () => Dispose): Dispose
    register<Props>(
      options: {
        name: string
        id?: string
        key?: string
        locale?: string
        inject?: () => object
        label?: () => string
        order?: number
      },
      component: ComponentType<Props>,
    ): Dispose
  }
  locale: {
    register(name: string, language: string, text: Record<string, string>): Dispose
    bind(name: string): Translate
  }
  effect(setup: () => Dispose): void
  inject(names: string[], callback: (ctx: Client) => void): void
  get(
    key: 'sessions',
  ): { list: { getSnapshot(): { byId: Record<string, { displayTitle?: string; title?: string }> } } } | undefined
  get(key: 'authorizationState'): { subscribe(handler: () => void): Dispose } | undefined
}

export const inject = ['slots', 'locale']
export function apply(ctx: Client) {
  const ns = 'memory.settings'
  ctx.effect(() => ctx.locale.register(ns, 'zh', zh))
  ctx.effect(() => ctx.locale.register(ns, 'en', en))
  const t = ctx.locale.bind(ns)
  const names = () => ctx.get('sessions')?.list.getSnapshot().byId ?? {}
  const Page = () => createElement(Center, { t, names })
  ctx.effect(() => {
    const css = document.createElement('style')
    css.textContent = style
    document.head.appendChild(css)
    return () => css.remove()
  })
  let mounted: Dispose | undefined
  let pending: AbortController | undefined
  function release() {
    mounted?.()
    mounted = undefined
  }
  async function sync() {
    pending?.abort()
    const { signal } = (pending = new AbortController())
    try {
      const res = await fetch('/plugins/memory/v1/center', {
        credentials: 'same-origin',
        cache: 'no-store',
        redirect: 'error',
        signal,
      })
      const allowed = res.ok && (await res.json()).center === true
      if (signal.aborted) return
      if (!allowed) return release()
      if (mounted) return
      const id = 'memory'
      const page = ctx.slots.inject('main', () =>
        ctx.slots.register(
          {
            name: 'main',
            key: id,
            locale: ns,
            inject: () => ({}),
          },
          Page,
        ),
      )
      const nav = ctx.slots.inject('sidebar.panellist', () =>
        ctx.slots.register(
          {
            name: 'sidebar.panellist',
            id,
            order: 19,
            locale: ns,
            label: () => t('nav'),
          },
          MemoryIcon,
        ),
      )
      mounted = () => {
        nav()
        page()
      }
    } catch {
      if (!signal.aborted) release()
    }
  }
  ctx.effect(() => {
    void sync()
    window.addEventListener('focus', sync)
    return () => {
      window.removeEventListener('focus', sync)
      pending?.abort()
      release()
    }
  })
  // Re-evaluate on account transitions. The server separately authorizes each operation.
  ctx.inject(['authorizationState'], (child) =>
    child.effect(() => {
      const stop = child.get('authorizationState')!.subscribe(() => {
        release()
        void sync()
      })
      void sync()
      return () => {
        stop()
        pending?.abort()
        release()
      }
    }),
  )
}
