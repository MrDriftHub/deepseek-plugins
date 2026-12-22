import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import DOMPurify from 'dompurify'
import { Marked } from 'marked'
import { failureKey } from '../api/request.ts'
import { fetchSkillPreview } from '../api/marketplace.ts'
import type { MarketKey, MarketTranslate } from '../i18n/messages.ts'

type Preview = { status: 'loading' } | { status: 'ready'; markdown: string } | { status: 'error'; error: MarketKey }

const documentMarkdown = new Marked({ renderer: {
  html: () => '',
  image: () => '',
  link({ tokens }) { return this.parser.parseInline(tokens) },
} })

/** Render the published document using text-only HTML attributes and no remote media. */
function MarkdownPreview({ markdown, tableLabel }: { markdown: string; tableLabel: string }) {
  const html = useMemo(() => {
    const parsed = documentMarkdown.parse(
      markdown.replace(/^\uFEFF?---[ \t]*\r?\n(?:[^\n]*\n)*?---[ \t]*(?:\r?\n|$)/, ''),
      { async: false },
    )
    const content = DOMPurify.sanitize(parsed, {
      ALLOWED_TAGS: ['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'em', 'strong', 'del', 'br', 'hr', 'pre', 'code',
        'blockquote', 'ul', 'ol', 'li', 'table', 'thead', 'tbody', 'tr', 'th', 'td'],
      ALLOWED_ATTR: ['start'],
      ALLOW_ARIA_ATTR: false,
      ALLOW_DATA_ATTR: false,
      RETURN_DOM_FRAGMENT: true,
    })
    const body = document.createElement('div')
    body.append(content)
    for (const table of body.querySelectorAll('table')) {
      const scroll = document.createElement('div')
      scroll.className = 'dsh-market-preview-table'
      scroll.tabIndex = 0
      scroll.setAttribute('role', 'region')
      scroll.setAttribute('aria-label', tableLabel)
      table.replaceWith(scroll)
      scroll.append(table)
    }
    return body.innerHTML
  }, [markdown, tableLabel])
  return <div className="dsh-market-markdown" dangerouslySetInnerHTML={{ __html: html }} />
}

/** Preview SKILL.md from the selected skill catalog. */
export function PreviewDialog({ item, trigger, t, onClose, load = fetchSkillPreview }: {
  item: { id: string; name: string }; trigger: HTMLButtonElement; t: MarketTranslate; onClose(): void
  load?: typeof fetchSkillPreview
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const [preview, setPreview] = useState<Preview>({ status: 'loading' })

  useLayoutEffect(() => {
    const dialog = ref.current
    if (!dialog) return
    dialog.showModal()
    dialog.querySelector<HTMLButtonElement>('.dsh-market-close')?.focus()
    return () => {
      if (dialog.open) dialog.close()
      if (trigger.isConnected) trigger.focus()
    }
  }, [trigger])

  useEffect(() => {
    const controller = new AbortController()
    void load(item.id, controller.signal).then(
      markdown => { if (!controller.signal.aborted) setPreview({ status: 'ready', markdown }) },
      error => { if (!controller.signal.aborted) setPreview({ status: 'error', error: failureKey(error, 'previewFailed') }) },
    )
    return () => controller.abort()
  }, [item.id, load])

  return <dialog ref={ref} className="dsh-market-preview-dialog" aria-labelledby={titleId}
    onCancel={event => { event.preventDefault(); onClose() }}
    onClick={event => { if (event.target === event.currentTarget) onClose() }}>
    <div className="dsh-market-preview-shell">
      <header className="dsh-market-preview-header">
        <h2 id={titleId}>{item.name}</h2>
        <button type="button" className="dsh-market-close" aria-label={t('close')} onClick={onClose}>
          <svg width="15" height="15" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
            <path strokeLinecap="round" d="m5 5 10 10M15 5 5 15" />
          </svg>
        </button>
      </header>
      <div className="dsh-market-preview-body" tabIndex={0} aria-label="SKILL.md" aria-busy={preview.status === 'loading'}>
        {preview.status === 'loading' && <div className="dsh-market-preview-skeleton" role="status" aria-label={t('previewLoading')}>
          <span className="dsh-market-placeholder" aria-hidden="true" />
          <span className="dsh-market-placeholder" aria-hidden="true" />
          <span className="dsh-market-placeholder" aria-hidden="true" />
          <span className="dsh-market-placeholder" aria-hidden="true" />
        </div>}
        {preview.status === 'error' && <p className="dsh-market-preview-error" role="alert">{t(preview.error)}</p>}
        {preview.status === 'ready' && <MarkdownPreview markdown={preview.markdown} tableLabel={t('previewTable')} />}
      </div>
    </div>
  </dialog>
}
