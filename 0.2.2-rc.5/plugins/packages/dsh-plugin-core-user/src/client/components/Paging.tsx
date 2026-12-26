import { useRef, useLayoutEffect, useState, type ReactNode } from 'react'
import { IconChevronLeftOutlineRegular, IconChevronRightOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import { useWords } from '../locales/messages'
import { pageNumbers } from '../utils/table'
import { Picker } from './Picker'

export function Paging<T>({ data, children }: {data: T[]; children(rows: T[]): ReactNode}) {
  const l = useWords()
  const scroll = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState(50)
  const [current, setPage] = useState(1)
  const count = Math.max(1, Math.ceil(data.length / size))
  const page = Math.min(count, current)
  const numbers = pageNumbers(page, count)
  useLayoutEffect(() => {
    if (scroll.current) scroll.current.scrollTop = 0
  }, [page,size])
  return <>
    <div className="cu-scroll" ref={scroll} tabIndex={0}>{children(data.slice((page-1)*size, page*size))}</div>
    {!!data.length && <footer className="cu-pager"><span aria-live="polite">{l.total} {data.length} {l.rows}</span>
      <nav aria-label={l.pagination}>
        <Picker pager label={l.size} value={String(size)}
          items={[20,50,100].map(n => ({id:String(n), label:[l.size,n,l.rows].join(' ')}))}
          onChange={id => { setSize(Number(id)); setPage(1) }}/>
        <button aria-label={l.prev} disabled={page === 1} onClick={() => setPage(page-1)}><IconChevronLeftOutlineRegular size={16}/></button>
        {numbers.map((n,i) => <span key={n} className="cu-page-number" data-current={n === page}>
          {i > 0 && n - numbers[i-1]! > 1 && <span aria-hidden="true">…</span>}
          <button aria-current={n===page?'page':undefined} onClick={() => setPage(n)}>{n}</button>
        </span>)}
        <button aria-label={l.next} disabled={page === count} onClick={() => setPage(page+1)}><IconChevronRightOutlineRegular size={16}/></button>
      </nav>
    </footer>}
  </>
}
