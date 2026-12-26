import { useEffect, useRef, useState } from 'react'
import { failure, useWords } from '../locales/messages'
import { type AccessState, type Snapshot, type Dialog, type Command, type Management } from '../../contracts/management'
import { directoryTarget } from '../utils/table'

const permission = { members: 'accounts.members', directory: 'identity.org', roles: 'roles.view' } as const
type Tab = keyof typeof permission

export function useManagement(state: AccessState, management: Management) {
  const l = useWords()
  const tabs = (Object.keys(permission) as Tab[]).filter(key => state.can(permission[key]))
  const [current,setCurrent] = useState<Tab>('members')
  const tab = tabs.find(key => key === current) ?? tabs[0]
  const [data,setData] = useState<Snapshot>()
  const [error,setError] = useState('')
  const [formError,setFormError] = useState('')
  // Keep the exact choices and revisions the editor was opened with.
  const [editor,edit] = useState<{ dialog: Dialog; data: Snapshot }>()
  const [busy,setBusy] = useState(false)
  const [reload,refresh] = useState(0)
  const [notice,notify] = useState<{id:number; text:string; success:boolean}>()
  const [selected,select] = useState<string | null>()
  const [collapsed,setCollapsed] = useState<string[]>([])
  const writing = useRef<AbortController | null>(null)
  const reading = useRef<AbortController | null>(null)
  const open = (next?: Dialog) => {
    edit(next && data ? { dialog: next, data } : undefined)
    setFormError('')
  }
  useEffect(() => () => writing.current?.abort(),[])
  useEffect(() => {
    function load() {
      reading.current?.abort()
      if (!tab || !state.can(permission[tab]) || writing.current) return
      const controller = reading.current = new AbortController()
      setError('')
      management.execute({action:'read',section:tab === 'directory' ? 'organizations' : tab},controller.signal).then(next => {
        if (controller.signal.aborted) return
        setData(next)
        if (tab === 'directory') select(id => directoryTarget(next, id).row?.id ?? null)
      }).catch(reason => {
        if (!controller.signal.aborted) { open(); setData(undefined); setError(failure(l,reason.message)) }
      })
    }
    const stop = state.subscribe(() => {
      // Scope revocation is authoritative, even if the set of visible keys is unchanged.
      reading.current?.abort()
      writing.current?.abort()
      writing.current = null
      setBusy(false)
      open()
      setData(undefined)
      refresh(n => n + 1)
    })
    const stopChanges = management.subscribe(changed => {
      if (tab && changed.includes(permission[tab])) load()
    })
    load()
    return () => { stop(); stopChanges(); reading.current?.abort() }
  },[state,management,reload,l,tab])

  async function save(input: Command) {
    if (!editor || writing.current) return
    const controller = writing.current = new AbortController()
    setBusy(true)
    setFormError('')
    reading.current?.abort()
    try {
      await management.execute({...input,revision:editor.data.revision,directoryRevision:editor.data.directoryRevision},controller.signal)
      if (controller.signal.aborted) return
      if (input.action === 'org.create' && typeof input.parentId === 'string') {
        const parent = input.parentId
        setCollapsed(ids => ids.filter(id => id !== parent))
      }
      open()
      notify({id:Date.now(), text:l.saved, success:true})
      refresh(n => n+1)
    } catch (reason) {
      if (controller.signal.aborted) return
      const code = (reason as Error).message
      if (['denied','missing','expired','conflict','unavailable'].includes(code)) {
        open()
        setData(undefined)
        if (code === 'expired') setError(failure(l,code))
        else {
          notify({id:Date.now(), text:failure(l,code), success:false})
          refresh(n => n+1)
        }
      } else setFormError(failure(l,code))
    } finally {
      if (writing.current === controller) { writing.current = null; setBusy(false) }
    }
  }

  function selectTab(next: Tab) {
    if (next === tab) return
    reading.current?.abort()
    open()
    setData(undefined)
    setCurrent(next)
  }
  return { tabs, tab, selectTab, data, selected, select, collapsed, setCollapsed, error,
    busy, formError, editor, open, save, notice, notify }
}
