import { useCallback, useEffect, useRef, useState } from 'react'
import {
  kinds,
  type Entry,
  type Item,
  type Candidate,
  type Source,
  type Snapshot,
  type Checkpoint,
  type Hit,
} from '../longterm/types.ts'
import { api, date, Empty, Group, Icon, Modal, Pick, Row, Tabs, Toggle } from './Controls'
import { SessionMemory } from './SessionMemory'
import { Preferences, type Run } from './Preferences'
import type { Translate } from './locale'

const pages = ['我的记忆', '待确认', '会话记忆', '使用记录', '设置']
const blank: Entry = {
  kind: '个人',
  text: '',
  scope: 'account',
  importance: 3,
  enabled: true,
  pinned: false,
  locked: false,
}
const fields = ({ text, kind, scope, importance, enabled, pinned, locked }: Entry) => ({
  text,
  kind,
  scope,
  importance,
  enabled,
  pinned,
  locked,
})
type Dialog =
  | { type: 'item' | 'delete' | 'history'; item: Item }
  | { type: 'edit'; item?: Item; candidate?: Candidate; source?: Source; value: Entry }
  | { type: 'source' | 'checkpoints'; title: string; session: string; rows: Checkpoint[] | null; failed?: boolean }
  | { type: 'recall'; hits: Hit[]; title: string }
const label = (s: Snapshot, id: string) =>
  id === 'account'
    ? '本账号通用'
    : id === 'ordinary'
      ? '普通对话'
      : (s.workspaces.find((w) => w.id === id)?.name ?? '工作区不可用')
const scopeOptions = (s: Snapshot) =>
  [['account', '本账号通用'], ['ordinary', '普通对话'], ...s.workspaces.map((w) => [w.id, w.name])] as [
    string,
    string,
  ][]
const sessionTitle = (s: Snapshot, id: string) => s.sessions.find((x) => x.id === id)?.name ?? '来源已删除或不可用'
export function Center({
  t,
  names,
}: {
  t: Translate
  names: () => Record<string, { displayTitle?: string; title?: string }>
}) {
  const [data, set] = useState<Snapshot>(),
    [tab, select] = useState(pages[0]),
    [section, start] = useState('长期记忆')
  const [query, search] = useState(''),
    [kind, filter] = useState(''),
    [scope, limit] = useState('')
  const [dialog, show] = useState<Dialog>(),
    [error, fail] = useState(''),
    [notice, say] = useState('')
  const [busy, wait] = useState(false),
    lock = useRef(false),
    content = useRef<HTMLDivElement>(null)
  const [record, choose] = useState('召回记录'),
    [trial, where] = useState('ordinary'),
    [question, ask] = useState(''),
    [hits, results] = useState<Hit[]>()
  const controller = useRef<AbortController>()
  const refresh = useCallback(async () => {
    const signal = controller.current?.signal
    const value = await api<Snapshot>({ op: 'view' }, signal)
    if (!signal?.aborted) {
      const titles = names()
      for (const x of value.sessions) x.name = titles[x.id]?.title || titles[x.id]?.displayTitle || x.id
      set(value)
    }
  }, [names])
  useEffect(() => {
    const c = (controller.current = new AbortController())
    void refresh().catch((e) => {
      if (!c.signal.aborted) fail(e.message)
    })
    return () => c.abort()
  }, [refresh])
  useEffect(() => {
    if (notice) {
      const id = setTimeout(() => say(''), 2600)
      return () => clearTimeout(id)
    }
  }, [notice])
  const run: Run = async (input, message) => {
    if (lock.current) return false
    lock.current = true
    wait(true)
    fail('')
    try {
      await api(input, controller.current?.signal)
      show(undefined)
      results(undefined)
      await refresh()
      if (message) say(message)
      return true
    } catch (e) {
      fail((e as Error).message)
      return false
    } finally {
      lock.current = false
      wait(false)
    }
  }
  function go(page: string, initial = '长期记忆') {
    results(undefined)
    say('')
    select(page)
    start(initial)
    show(undefined)
    fail('')
    content.current?.scrollTo(0, 0)
  }
  function reload() {
    fail('')
    void refresh().catch((e) => {
      set(undefined)
      fail(e.message)
    })
  }
  function open(d?: Dialog) {
    fail('')
    show(d)
  }
  async function read(session: string, source?: Source) {
    const pending: Extract<Dialog, { rows: unknown }> = {
      type: source ? 'source' : 'checkpoints',
      title: source ? '记忆来源' : '会话记忆',
      session,
      rows: null,
    }
    open(pending)
    try {
      const rows = await api<Checkpoint[]>(
        source ? { op: 'source', source } : { op: 'checkpoints', session },
        controller.current?.signal,
      )
      show((current) => current === pending ? { ...pending, rows } : current)
    } catch {
      show((current) => current === pending ? { ...pending, failed: true } : current)
    }
  }
  const heading = (
    <div className="headline">
      <h1>记忆管理</h1>
      <button className="ico end" title="刷新" aria-label="刷新" onClick={reload}>
        <Icon name="refresh" />
      </button>
    </div>
  )
  if (!data)
    return (
      <section className="ymc ymc-root">
        {heading}
        <Empty>{error || '正在读取记忆…'}</Empty>
      </section>
    )
  const s = data
  const find = (id?: string) => s.items.find((x) => x.id === id)
  const detail = (item: Item) => open({ type: 'item', item })
  const match = s.items.filter(
    (x) =>
      (!kind || x.kind === kind) &&
      (!scope || x.scope === scope) &&
      x.text.toLowerCase().includes(query.trim().toLowerCase()),
  )
  function list() {
    return (
      <>
        <div className="tools">
          <label className="searchfield">
            <Icon name="search" />
            <input
              aria-label="搜索记忆"
              placeholder="搜索记忆"
              value={query}
              onChange={(e) => search(e.target.value)}
            />
          </label>
          <Pick label="类型" values={[['', '全部类型'], ...kinds]} value={kind} change={filter} />
          <Pick label="范围" values={[['', '全部范围'], ...scopeOptions(s)]} value={scope} change={limit} />
          <button className="action main end" onClick={() => open({ type: 'edit', value: blank })}>
            <Icon name="plus" />
            新增记忆
          </button>
        </div>
        {match.length ? (
          <>
            <div className="tableline head">
              <span>记忆内容</span>
              <span>类型</span>
              <span>适用范围</span>
              <span>更新时间</span>
              <span />
            </div>
            {match.map((x) => (
              <button className="tableline" key={x.id} onClick={() => detail(x)}>
                <span>
                  {x.pinned && (
                    <span className="pin" aria-label="固定">
                      <Icon name="pin" />
                    </span>
                  )}
                  {x.text.slice(0, 140)}
                  {x.text.length > 140 ? '…' : ''}
                  {x.locked && (
                    <span aria-label="锁定">
                      {' '}
                      <Icon name="lock" />
                    </span>
                  )}
                  {!x.enabled && <small>　已停用</small>}
                </span>
                <span>{x.kind}</span>
                <span>{label(s, x.scope)}</span>
                <time title={date(x.updated)}>{date(x.updated).split(' ')[0]}</time>
                <Icon name="right" />
              </button>
            ))}
            <div className="tblend">
              <span>共 {match.length} 条</span>
              <span>仅本人可见</span>
            </div>
          </>
        ) : (
          <Empty>{s.items.length ? '没有符合条件的记忆' : '还没有长期记忆'}</Empty>
        )}
      </>
    )
  }
  function review() {
    if (!s.candidates.length) return <Empty>暂无待确认的记忆</Empty>
    return s.candidates.map((x) => (
      <section key={x.id} className="entry">
        <div className="line">
          <h2>{x.duplicate ? '合并建议' : x.target ? '更新建议' : '新增建议'}</h2>
          <small>
            {x.kind} · {label(s, x.scope)}
          </small>
        </div>
        {x.target && <p className="old">{find(x.target)?.text}</p>}
        {x.duplicate && <p className="old">{find(x.duplicate)?.text}</p>}
        <p>{x.text}</p>
        <small>{x.reason}</small>
        <div className="acts">
          {x.source && (
            <button className="link" onClick={() => void read(x.source!.session, x.source)}>
              查看来源
            </button>
          )}
          <button className="link end" onClick={() => void run({ op: 'ignore', id: x.id }, '已忽略')}>
            忽略
          </button>
          <button className="action" onClick={() => open({ type: 'edit', candidate: x, value: fields(x) })}>
            编辑后确认
          </button>
          <button
            className="action main"
            onClick={() => void run({ op: 'approve', id: x.id, value: fields(x) }, '记忆已更新')}
          >
            {x.duplicate ? '确认合并' : x.target ? '确认更新' : '确认保存'}
          </button>
        </div>
      </section>
    ))
  }
  function versions(id?: string) {
    const rows = s.versions.filter((v) => !id || v.id === id)
    return rows.length ? (
      rows.map((v) => (
        <div className="entry" key={v.id + v.revision}>
          <div className="line">
            <h3>
              {v.action} · 版本 {v.revision}
            </h3>
            <small>{date(v.time)}</small>
          </div>
          <p>{v.text}</p>
        </div>
      ))
    ) : (
      <Empty>暂无变更记录</Empty>
    )
  }
  function showHits(rows: Hit[]) {
    return rows.length ? (
      rows.map((h, i) => {
        const item = find(h.id)
        const text = s.versions.find((v) => v.id === h.id && v.revision === h.revision)?.text ?? '已删除'
        return (
          <button key={i} disabled={!item} className="strip" onClick={() => item && detail(item)}>
            <span>
              {text}
              <small>
                {h.reason}
                {h.revision ? ' · 版本 ' + h.revision : ''}
              </small>
            </span>
            <Icon name="right" />
          </button>
        )
      })
    ) : (
      <Empty>未命中记忆</Empty>
    )
  }
  function records() {
    return (
      <>
        <Tabs values={['召回记录', '变更记录', '召回验证']} value={record} change={choose} />
        {record === '变更记录' ? (
          versions()
        ) : record === '召回验证' ? (
          <div className="form">
            <Group title="召回验证" caption="仅预览，不调用模型">
              <div className="block">
                对话范围
                <Pick
                  label="对话范围"
                  values={scopeOptions(s).slice(1)}
                  value={trial}
                  change={(v) => {
                    where(v)
                    results(undefined)
                  }}
                />
              </div>
              <label className="block">
                测试问题
                <textarea
                  rows={3}
                  value={question}
                  maxLength={4000}
                  onChange={(e) => {
                    ask(e.target.value)
                    results(undefined)
                  }}
                />
              </label>
              <div className="acts">
                <button
                  disabled={!question.trim()}
                  className="action main"
                  onClick={() =>
                    void api<Hit[]>({ op: 'preview', query: question, scope: trial })
                      .then(results)
                      .catch((e) => fail(e.message))
                  }
                >
                  验证召回
                </button>
              </div>
              {hits && showHits(hits)}
            </Group>
          </div>
        ) : s.recalls.length ? (
          s.recalls.map((x, i) => (
            <button
              className="strip"
              key={i}
              onClick={() => open({ type: 'recall', title: '第 ' + x.turn + ' 轮使用的记忆', hits: x.hits })}
            >
              <span>
                {sessionTitle(s, x.session)}
                <small>
                  第 {x.turn} 轮 · {date(x.time)}
                </small>
              </span>
              <small>{x.hits.length} 条</small>
              <Icon name="right" />
            </button>
          ))
        ) : (
          <Empty>暂无召回记录</Empty>
        )}
      </>
    )
  }
  function page() {
    if (tab === '设置') return <Preferences t={t} data={s} run={run} initial={section} />
    if (tab === '会话记忆')
      return (
        <Group title="会话记忆" caption="临时对话与压缩检查点">
          {s.sessions.length ? (
            s.sessions.map((x) => (
              <button className="strip" key={x.id} onClick={() => void read(x.id)}>
                <span>
                  {x.name}
                  <small>{label(s, x.scope)}</small>
                </span>
                <Icon name="right" />
              </button>
            ))
          ) : (
            <Empty>暂无会话</Empty>
          )}
        </Group>
      )
    if (!s.connected)
      return (
        <Empty>
          长期记忆库未连接，会话压缩仍可使用。
          {s.admin && (
            <button className="link" onClick={() => go('设置', '数据库连接')}>
              数据库连接
            </button>
          )}
        </Empty>
      )
    return tab === '我的记忆' ? list() : tab === '待确认' ? review() : records()
  }
  function renderDialog(d: Dialog) {
    const close = () => {
      if (!busy) open()
    }
    const props = { close, error }
    const cancel = (
      <button className="action" onClick={close}>
        取消
      </button>
    )
    if (d.type === 'edit') {
      const v = d.value
      function edit(patch: Partial<Entry>) {
        if (d.type === 'edit') show({ ...d, value: { ...v, ...patch } })
      }
      const op = d.candidate
        ? { op: 'approve', id: d.candidate.id }
        : d.item
          ? { op: 'change', id: d.item.id, revision: d.item.revision }
          : { op: 'add', source: d.source }
      return (
        <Modal
          {...props}
          title={d.candidate ? '编辑后确认' : d.item ? '编辑记忆' : '新增记忆'}
          actions={
            <>
              {cancel}
              <button
                className="action main"
                disabled={!v.text.trim() || busy || (v.kind === '项目' && !s.workspaces.length)}
                onClick={() => void run({ ...op, value: v }, '记忆已保存')}
              >
                {d.candidate ? '确认保存' : '保存'}
              </button>
            </>
          }
        >
          <label className="block">
            记忆内容
            <textarea rows={5} maxLength={4000} value={v.text} onChange={(e) => edit({ text: e.target.value })} />
          </label>
          <Row label="类型">
            <Pick
              label="记忆类型"
              value={v.kind}
              values={kinds}
              change={(kind) =>
                edit({
                  kind: kind as Entry['kind'],
                  scope:
                    kind === '项目' && !s.workspaces.some((w) => w.id === v.scope)
                      ? (s.workspaces[0]?.id ?? '')
                      : kind === '个人' && v.scope !== 'ordinary'
                        ? 'account'
                        : v.scope || 'account',
                })
              }
            />
          </Row>
          <Row label="适用范围">
            {v.kind === '项目' && !s.workspaces.length ? (
              <small>请先创建工作区</small>
            ) : (
              <Pick
                label="适用范围"
                value={v.scope}
                values={
                  v.kind === '项目'
                    ? scopeOptions(s).slice(2)
                    : v.kind === '个人'
                      ? scopeOptions(s).slice(0, 2)
                      : scopeOptions(s)
                }
                change={(scope) => edit({ scope })}
              />
            )}
          </Row>
          <Row label="重要程度">
            <Pick
              label="重要程度"
              value={String(v.importance)}
              values={['1', '2', '3', '4', '5']}
              change={(v) => edit({ importance: Number(v) })}
            />
          </Row>
          <Toggle label="固定召回" on={v.pinned} change={(pinned) => edit({ pinned })} />
        </Modal>
      )
    }
    if (d.type === 'recall')
      return (
        <Modal {...props} title={d.title}>
          {showHits(d.hits)}
        </Modal>
      )
    if ('rows' in d)
      return (
        <Modal {...props} title={d.title}>
          {d.type === 'checkpoints' && (
            <>
              {s.connected && <SessionMemory key={d.session} session={d.session} />}
              <h3>会话检查点</h3>
            </>
          )}
          {d.failed ? (
            <p role="alert" className="alert">{d.type === 'source' ? '来源已删除或暂不可用。' : '暂时无法读取会话检查点。'}</p>
          ) : d.rows === null ? (
            <div aria-busy="true" className="note">正在读取…</div>
          ) : d.rows.length ? (
            d.rows.map(({ source, text, time }) => (
              <div key={source.seq} className="entry">
                <small>
                  {sessionTitle(s, source.session)} · {date(time)}
                </small>
                <p className="bodyline">{text}</p>
                {d.type === 'checkpoints' && s.connected && (
                  <button
                    className="link"
                    onClick={() => {
                      const scope = s.sessions.find((x) => x.id === source.session)!.scope
                      open({
                        type: 'edit',
                        source,
                        value: { ...blank, kind: '情景', scope, text: text.slice(0, 4000) },
                      })
                    }}
                  >
                    保存为记忆
                  </button>
                )}
              </div>
            ))
          ) : (
            <Empty>尚未生成压缩检查点</Empty>
          )}
        </Modal>
      )
    const x = d.item
    if (d.type === 'history')
      return (
        <Modal {...props} title="历史版本">
          {versions(x.id)}
        </Modal>
      )
    if (d.type === 'delete')
      return (
        <Modal
          {...props}
          title="删除这条记忆？"
          confirm
          actions={
            <>
              {cancel}
              <button
                className="action main"
                disabled={busy}
                onClick={() => void run({ op: 'delete', id: x.id, revision: x.revision }, '已删除')}
              >
                删除
              </button>
            </>
          }
        >
          <div className="note">{x.text}</div>
          <p>删除后将停止召回并清除历史版本。已有对话和压缩摘要中的内容仍会保留。</p>
        </Modal>
      )
    const change = async (patch: Partial<Entry>) => {
      if (lock.current) return
      lock.current = true
      wait(true)
      fail('')
      try {
        await api(
          { op: 'change', id: x.id, revision: x.revision, value: { ...fields(x), ...patch } },
          controller.current?.signal,
        )
        await refresh()
        show((old) =>
          old?.type === 'item' && old.item.id === x.id
            ? { type: 'item', item: { ...x, ...patch, updated: Date.now(), revision: x.revision + 1 } }
            : old,
        )
      } catch (e) {
        fail((e as Error).message)
      } finally {
        lock.current = false
        wait(false)
      }
    }
    return (
      <Modal
        {...props}
        title="记忆详情"
        actions={
          <>
            <button className="danger" onClick={() => open({ type: 'delete', item: x })}>
              删除
            </button>
            <button className="action" onClick={() => open({ type: 'history', item: x })}>
              历史版本
            </button>
            <button className="action main" onClick={() => open({ type: 'edit', item: x, value: fields(x) })}>
              编辑
            </button>
          </>
        }
      >
        <div className="note bodyline">{x.text}</div>
        <dl className="pairs">
          <dt>类型</dt>
          <dd>{x.kind}</dd>
          <dt>适用范围</dt>
          <dd>{label(s, x.scope)}</dd>
          <dt>来源</dt>
          <dd>
            {x.sources.length
              ? x.sources.map((src, i) => (
                  <button key={i} className="link" onClick={() => void read(src.session, src)}>
                    {sessionTitle(s, src.session)}
                  </button>
                ))
              : '手动新增'}
          </dd>
          <dt>更新时间</dt>
          <dd>{date(x.updated)}</dd>
          <dt>最近使用</dt>
          <dd>{x.used ? date(x.used) : '尚未使用'}</dd>
          <dt>重要程度</dt>
          <dd>{x.importance} / 5</dd>
        </dl>
        <Toggle label="启用" on={x.enabled} change={(enabled) => change({ enabled })} />
        <Toggle label="固定召回" on={x.pinned} change={(pinned) => change({ pinned })} />
        <Toggle label="锁定，防止自动改写" on={x.locked} change={(locked) => change({ locked })} />
      </Modal>
    )
  }
  return (
    <section className="ymc ymc-root" aria-label="记忆管理" aria-busy={busy}>
      {heading}
      <div className="tabs" role="tablist" aria-label="记忆管理">
        {pages.map((name) => (
          <button key={name} role="tab" aria-selected={name === tab} onClick={() => go(name)}>
            {name}
            {name === '待确认' && s.candidates.length > 0 && <span className="count">{s.candidates.length}</span>}
          </button>
        ))}
      </div>
      {error && !dialog && (
        <div className="alert" role="alert">
          {error}
        </div>
      )}
      <div className="ymc-scroll" ref={content} role="tabpanel">
        {page()}
      </div>
      {dialog && renderDialog(dialog)}
      {notice && (
        <div className="notice" role="status">
          {notice}
        </div>
      )}
    </section>
  )
}
