import { useEffect, useState } from 'react'
import { api, Toggle } from './Controls'

type Status = { temporary: boolean; pending: number; hits: { text?: string; reason: string }[] }

// Mounted only in the selected session's detail dialog.
export function SessionMemory({ session }: { session: string }) {
  const [status, setStatus] = useState<Status>()
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    void api<Status>({ op: 'conversation', session }, signal)
      .then((result) => {
        if (!signal.aborted) setStatus(result)
      })
      .catch((e) => {
        if (!signal.aborted) setError(e.message)
      })
    return () => controller.abort()
  }, [session])

  async function change(temporary: boolean) {
    if (saving) return
    setSaving(true)
    setError('')
    try {
      setStatus(await api<Status>({ op: 'conversation', session, temporary }))
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <section className="entry" aria-busy={saving || (!status && !error)}>
      {error && <p role="alert" className="alert">{error}</p>}
      {status && (
        <>
          <fieldset disabled={saving}>
            <Toggle label="临时对话" on={status.temporary} change={change} />
          </fieldset>
          {status.temporary ? (
            <p className="muted">此后不再读取或生成长期记忆。既有对话内容仍会保留。</p>
          ) : (
            <>
              {status.pending > 0 && <p className="note">有 {status.pending} 条建议，请在「待确认」中核对。</p>}
              {status.hits.length > 0 && <h3>最近使用的记忆</h3>}
              {status.hits.map((hit, i) => (
                <p key={i}>
                  {hit.text ?? '记忆已变更或删除'} <small>{hit.reason}</small>
                </p>
              ))}
            </>
          )}
        </>
      )}
    </section>
  )
}
