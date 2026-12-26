import { visiblePages } from '../pages.ts'
import { Center } from './center/Center'
import centerStyle from './center/center.css?inline'
import compressionStyle from './settings/compression.css?inline'
import { createElement, type ComponentType } from 'react'
import { MemoryIcon } from './components/MemoryIcon'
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
  get(key: 'access.state'): { can(key: string): boolean; when(key: string, mount: () => Dispose): Dispose }
}

export const inject = ['slots', 'locale']
export function apply(ctx: Client) {
  const ns = 'memory.settings'
  ctx.effect(() => ctx.locale.register(ns, 'zh', zh))
  ctx.effect(() => ctx.locale.register(ns, 'en', en))
  const t = ctx.locale.bind(ns)
  ctx.effect(() => {
    const css = document.createElement('style')
    css.textContent = [centerStyle, compressionStyle].join('\n')
    document.head.appendChild(css)
    return () => css.remove()
  })
  ctx.inject(['access.state'], scope => {
    const access = scope.get('access.state')
    scope.effect(() => access.when('memory.center', () => {
      if (!visiblePages(key => access.can(key)).length) return () => {}
      const Page = () => createElement(Center, { t })
      const id = 'memory'
      const page = ctx.slots.inject('main', () => ctx.slots.register({
        name: 'main', key: id, locale: ns, inject: () => ({}),
      }, Page))
      const nav = ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
        name: 'sidebar.panellist', id, order: 19, locale: ns, label: () => t('nav'),
      }, MemoryIcon))
      return () => { nav(); page() }
    }))
  })
}
