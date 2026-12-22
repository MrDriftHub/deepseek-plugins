import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type { SessionProjectionSummaryExcluded } from '@deepseek-ai/dsh-session-projection/types'
import { useEffect, useRef, useState } from 'react'
import type { Api } from '../transport/api'

const kind = 'ui-rag-file'
const preview = 'dsh-plugin-app-rag/preview'
const section = 'conversation.session.panel.section'
const zh = { files: '知识库文件', more: '显示其余 {count} 个', less: '收起', failed: '文件加载失败' }
const en = { files: 'Knowledge files', more: 'Show {count} more', less: 'Show less', failed: 'Could not load files' }
type FileRef = { id: string; name: string }

declare module '@deepseek-ai/dsh-session-projection/types' {
  interface SessionProjectionMap {
    uiRagFiles: SessionProjectionSummaryExcluded<readonly string[]>
  }
}

declare module '@deepseek-ai/dsh-client-ui-sidebar-right/client' {
  interface SidebarRightTabParamsMap {
    [kind]: { ragFile: FileRef }
  }
}

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap { [kind]: keyof typeof zh }
  // The optional panel is supplied by the Web Profile, not bundled with ui-rag.
  interface SlotMap {
    [section]: { kind: 'list'; scope: 'session'; owner: { dismissOverlay(): void } }
  }
}

type Labels = PropsLocale<typeof kind>
type FilesProps = PropsRuntime<typeof section> & Labels & { api: Api; open(file: FileRef): void }

function FileList({ ids, api, open, t }: Pick<FilesProps, 'api' | 'open' | 't'> & { ids: readonly string[] }) {
  const [files, setFiles] = useState<FileRef[]>([])
  const [expanded, setExpanded] = useState(false)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let pending: AbortController | undefined
    async function refresh() {
      pending?.abort()
      pending = new AbortController()
      const { signal } = pending
      const rows: FileRef[] = []
      try {
        for (let i = 0; i < ids.length; i += 200) {
          const batch = await api.call<FileRef[]>('documents/resolve', { ids: ids.slice(i, i + 200) }, undefined, signal)
          if (signal.aborted) return
          rows.push(...batch)
        }
        setFiles(rows)
        setFailed(false)
      } catch {
        if (signal.aborted) return
        setFiles([])
        setFailed(true)
      }
    }
    const onFocus = () => { void refresh() }
    onFocus()
    window.addEventListener('focus', onFocus)
    return () => {
      pending?.abort()
      window.removeEventListener('focus', onFocus)
    }
  }, [api, ids])
  if (failed) return <span className="uir-session-error" role="status">{t('failed')}</span>
  if (!files.length) return null
  const fold = files.length > 6
  const shown = fold && !expanded ? files.slice(0, 5) : files
  return <div className="uir-session-files">
    {shown.map(file => <button type="button" key={file.id} onClick={() => open(file)}
      onMouseEnter={event => {
        const row = event.currentTarget
        if (row.scrollWidth > row.clientWidth) row.title = file.name
        else row.removeAttribute('title')
      }}>{file.name}</button>)}
    {fold && <button type="button" className="uir-session-fold" aria-expanded={expanded}
      onClick={() => setExpanded(!expanded)}>
      {expanded ? t('less') : t('more', { count: files.length - 5 })}
    </button>}
  </div>
}

function Files({ api, open, sessionId, useProjection, dismissOverlay, t }: FilesProps) {
  const ids = useProjection('uiRagFiles')
  if (!ids?.length) return null
  return <FileList key={sessionId} ids={ids} api={api} t={t} open={file => {
    open(file)
    dismissOverlay()
  }} />
}

function Reader({ useTabInfo, t }: PropsRuntime<'sidebar.right.pane.tab'> & Labels) {
  const { tab } = useTabInfo()
  const params = tab.navigation.params
  const file = params && 'ragFile' in params ? params.ragFile : undefined
  const frame = useRef<HTMLIFrameElement>(null)
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.origin === location.origin && event.source === frame.current?.contentWindow && event.data === 'uir-close-reader')
        tab.actions.close()
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [tab.actions])
  if (!file || !/^[a-f0-9-]{36}$/.test(file.id)) return <span role="status">{t('failed')}</span>
  return <iframe key={file.id} ref={frame} className="uir-session-reader" title={file.name}
    src={'/api/ui-rag/preview/' + file.id} />
}

function Title({ useTabInfo, t }: PropsRuntime<'sidebar.right.pane.tab.title'> & Labels) {
  const params = useTabInfo().tab.navigation.params
  return <span className="uir-session-title">{params && 'ragFile' in params ? params.ragFile.name : t('files')}</span>
}

export function registerFiles(parent: Context, api: Api) {
  const fiber = parent.inject(['sidebarRight', 'sidebarRightTabs', 'locale'], ctx => {
    ctx.effect(() => ctx.locale.register(kind, { zh, en }), 'ui-rag: session labels')
    const t = ctx.locale.bind(kind)
    ctx.effect(() => ctx.sidebarRightTabs.register({ id: preview, kind, title: () => t('files') }), 'ui-rag: reader')
    ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register(
      { name: 'sidebar.right.pane.tab', key: preview, locale: kind }, Reader,
    )), 'ui-rag: reader body')
    ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab.title', () => ctx.slots.register(
      { name: 'sidebar.right.pane.tab.title', key: preview, locale: kind }, Title,
    )), 'ui-rag: reader title')
    ctx.effect(() => ctx.slots.inject(section, () => ctx.slots.register({
      name: section, id: 'ui-rag-files', label: () => t('files'), order: 50, locale: kind,
      inject: () => ({
        api,
        open: (ragFile: FileRef) => ctx.sidebarRight.openContent(kind, { ragFile }, { key: 'current' }),
      }),
    }, Files)), 'ui-rag: conversation files')
  })
  return () => { void fiber.dispose() }
}
