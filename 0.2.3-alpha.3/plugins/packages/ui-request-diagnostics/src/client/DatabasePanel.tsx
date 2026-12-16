import {useState} from 'react'
import type {Bootstrap,Database,Service} from './api'

export function DatabasePanel({state,service,saved,busy,setBusy}:{
  state:Bootstrap; service:Service; saved:(s:Bootstrap)=>void; busy:boolean; setBusy:(v:boolean)=>void
}) {
  const db=state.database
  const [draft,update]=useState<Database>({address:db.address??'',schema:db.schema??'request_diagnostics',ssl:!!db.ssl,password:''})
  const [message,notify]=useState('')
  function change(part:Partial<Database>) {
    update({...draft,...part})
    notify('')
  }
  async function connect(test:boolean) {
    if (busy || !db.editable) return
    setBusy(true)
    notify(test?'正在测试连接…':'正在保存连接…')
    try {
      const next=await service.connect(state,draft,test)
      if (!test) {
        saved(next)
        update({...draft,address:next.database.address!,password:''})
      }
      notify(test?'连接测试通过':'连接已保存')
    } catch(e) { notify((e as Error).message) }
    finally { setBusy(false) }
  }
  return <section className="rd-database">
    <div className="rd-line"><h2>PostgreSQL</h2>
      <span role="status">{db.connected?'已连接':db.configured?'连接异常':'未配置'}</span>
    </div>
    {db.editable && <form onSubmit={e=>{e.preventDefault(); void connect(false)}}>
      <label>连接地址<input disabled={busy} type="text" required autoComplete="off" spellCheck={false} maxLength={1600}
        placeholder="postgresql://用户名@主机:5432/数据库" value={draft.address} onChange={e=>change({address:e.target.value})}/></label>
      <label>Schema<input disabled={busy} required maxLength={63} value={draft.schema} onChange={e=>change({schema:e.target.value})}/></label>
      <label>密码<input disabled={busy} type="password" autoComplete="new-password" required={!db.configured} maxLength={4096}
        placeholder={db.configured?'留空沿用当前凭据':'请输入数据库密码'} value={draft.password} onChange={e=>change({password:e.target.value})}/></label>
      <label className="rd-tls"><input disabled={busy} type="checkbox" checked={draft.ssl} onChange={e=>change({ssl:e.target.checked})}/>使用 TLS 验证证书</label>
      <div className="rd-actions"><span role="status">{message}</span>
        <button className="rd-btn" type="button" disabled={busy} onClick={()=>void connect(true)}>测试连接</button>
        <button className="rd-btn strong" disabled={busy}>保存连接</button>
      </div>
    </form>}
  </section>
}
