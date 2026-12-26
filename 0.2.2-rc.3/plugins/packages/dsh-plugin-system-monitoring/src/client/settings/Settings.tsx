import { useLayoutEffect, useRef, useState, type ClipboardEvent } from 'react'
import type { Section } from './preferences'
import { lines, positions } from '../../inspect.js'
import { Icon, Modal, Pick } from '../components/Controls'
import type { Settings, Rule, Replacement } from '../transport/api'

function Switch({label,on,toggle}:{label:string;on:boolean;toggle:()=>void}) {
  return <button type="button" className="rd-switch" aria-label={label} role="switch" aria-checked={on} onClick={toggle}/>
}
type Editing = {index:number;remove?:boolean}
type RuleProps = {rules:Rule[];busy:boolean;save:(rules:Rule[])=>Promise<string|undefined>}
function entries(rule?:Rule) {
  const values=new Map(rule?.replacements?.map(r=>[r.phrase,r.replacement]))
  return (rule?.words ?? ['']).map(phrase=>({phrase,replacement:values.get(phrase) ?? ''}))
}
function conflict(rule:Rule,others:Rule[]) {
  if (!rule.enabled || !rule.replacements?.length) return ''
  const values=new Map(rule.replacements.map(r=>[r.phrase,r.replacement]))
  for (const other of others) {
    if (!other.enabled || other===rule) continue
    for (const {phrase,replacement} of other.replacements ?? []) {
      const current=values.get(phrase)
      if (current && current!==replacement) return '「'+phrase+'」与已启用的「'+other.name+'」组替换值不同，请先统一替换值'
    }
  }
  return ''
}

function Editor({rules,edit,save,busy,close}:RuleProps & {edit:Editing;close:()=>void}) {
  const rule = rules[edit.index]
  const [name,setName] = useState(rule?.name ?? '')
  const [rows,setRows] = useState(()=>entries(rule))
  const [scope,setScope] = useState(rule?.scope ?? positions.slice(0,2))
  const [error,setError] = useState('')
  const list=useRef<HTMLDivElement>(null)
  const pending=useRef<number>()
  useLayoutEffect(()=>{
    if (pending.current===undefined) return
    list.current?.querySelectorAll<HTMLInputElement>('[data-phrase]')[pending.current]?.focus()
    pending.current=undefined
  },[rows])
  function update(next:Replacement[],focus?:number) {
    setError('')
    pending.current=focus
    setRows(next.length?next:[{phrase:'',replacement:''}])
  }
  function paste(e:ClipboardEvent<HTMLInputElement>,index:number,column:keyof Replacement) {
    const text=e.clipboardData.getData('text/plain')
    const input=e.currentTarget
    const merged=input.value.slice(0,input.selectionStart??0)+text+input.value.slice(input.selectionEnd??input.value.length)
    if (!/[\r\n]/.test(text)) {
      if (merged.length>512) {
        e.preventDefault()
        setError('每条关键词或替换值最多 512 个字符')
      }
      return
    }
    e.preventDefault()
    const phrases=lines(merged)
    if (!phrases.length) return
    if (column==='replacement') {
      if (phrases.length>1 || phrases[0].length>512) return setError('替换值只支持一行，最多 512 个字符')
      return update(rows.map((r,i)=>i===index?{...r,replacement:phrases[0]}:r))
    }
    if (rows.length-1+phrases.length>64) return setError('每组最多 64 条，请减少粘贴的行数')
    if (phrases.some(p=>p.length>512)) return setError('每条关键词或句子最多 512 个字符')
    const added=phrases.map((phrase,i)=>({phrase,replacement:i?'':rows[index].replacement}))
    update([...rows.slice(0,index),...added,...rows.slice(index+1)],index+added.length-1)
  }
  async function commit(next:Rule[]) {
    setError('')
    const message=await save(next)
    if (message) setError(message)
    else close()
  }
  const submit = () => {
    if (busy) return
    const rest = rules.filter((_,i)=>i!==edit.index)
    if (edit.remove) return commit(rest)
    if (!name.trim()) return setError('请填写分组名称')
    if (rest.some(r=>r.name.toLowerCase()===name.trim().toLowerCase())) return setError('分组名称已被使用')
    const unique=new Map<string,Replacement>()
    for (const [i,row] of rows.entries()) {
      const phrase=row.phrase.trim(), replacement=row.replacement.trim()
      if (!phrase) return setError('请填写第 '+(i+1)+' 行的关键词或句子')
      if (phrase.length>512 || replacement.length>512) return setError('第 '+(i+1)+' 行的关键词或替换值超过 512 个字符')
      const earlier=unique.get(phrase)
      if (earlier && earlier.replacement!==replacement) return setError('第 '+(i+1)+' 行的「'+phrase+'」有不同的替换值，请只保留一种')
      if (!earlier) unique.set(phrase,{phrase,replacement})
    }
    const pairs=Array.from(unique.values())
    const words=pairs.map(r=>r.phrase)
    const replacements=pairs.filter(r=>r.replacement)
    if (replacements.length && !scope.includes('请求体')) return setError('填写替换值后，请勾选「请求体」')
    if (!scope.length) return setError('请至少选择一个检测位置')
    if (rest.reduce((n,r)=>n+r.words.length,words.length)>256) return setError('所有分组合计最多 256 条')
    const next = rules.slice()
    next[edit.index] = {name:name.trim(),words,scope,enabled:rule?.enabled ?? true,...(replacements.length?{replacements}:{})}
    const message=conflict(next[edit.index],rest)
    if (message) return setError(message)
    return commit(next)
  }
  if (edit.remove && !rule) return null
  return <Modal title={edit.remove?'删除分组':rule?'编辑关键词组':'添加关键词组'} close={close}>
    <form onChange={()=>setError('')} onSubmit={e=>{e.preventDefault();submit()}}>
      {edit.remove?<p>删除「{rule.name}」和其中的 {rule.words.length} 条检测内容？删除后所有账号都将停用这组规则。</p>:<>
        <label>分组名称<input required maxLength={32} value={name} placeholder="例如，项目名称" onChange={e=>setName(e.target.value)}/></label>
        <small>填写替换值后，所有账号在网页端发送普通聊天文本时都会自动替换命中的内容。留空仅检测。</small>
        <div className="rd-pair rd-pair-head" aria-hidden="true"><span>关键词或句子</span><span/><span>替换为</span></div>
        <div ref={list} className="rd-pairs">{rows.map((row,i)=>
          <div key={i} className="rd-pair">
            <input data-phrase="" aria-label={'第 '+(i+1)+' 行关键词或句子'} placeholder="关键词或完整句子" required maxLength={512}
              value={row.phrase} onPaste={e=>paste(e,i,'phrase')}
              onChange={e=>update(rows.map((r,j)=>j===i?{...r,phrase:e.target.value}:r))}/>
            <span className="rd-arrow" aria-hidden="true">→</span>
            <input aria-label={'第 '+(i+1)+' 行替换为'} placeholder="留空仅检测" maxLength={512}
              value={row.replacement} onPaste={e=>paste(e,i,'replacement')}
              onChange={e=>update(rows.map((r,j)=>j===i?{...r,replacement:e.target.value}:r))}/>
            <button type="button" aria-label={'移除第 '+(i+1)+' 行'} onClick={()=>update(rows.filter((_,j)=>j!==i),Math.max(0,Math.min(i,rows.length-2)))}>
              <Icon name="X"/></button>
          </div>)}</div>
        <button className="rd-btn rd-pair-add" type="button" disabled={rows.length>=64}
          onClick={()=>update([...rows,{phrase:'',replacement:''}],rows.length)}><Icon name="Plus"/>添加</button>
        <fieldset><legend>检测位置</legend>{positions.map(p=><label key={p}>
          <input type="checkbox" checked={scope.includes(p)}
            onChange={e=>setScope(e.target.checked?[...scope,p]:scope.filter(s=>s!==p))}/>{p}</label>)}</fieldset>
      </>}
      <div className="rd-actions">
        {error && <p role="alert">{error}</p>}
        <button className="rd-btn" type="button" onClick={close}>取消</button>
        <button className="rd-btn strong" type="submit">{busy?'保存中…':edit.remove?'删除':'确定'}</button></div>
    </form>
  </Modal>
}

type PreferenceProps = {
  section?:Section; busy:boolean; changed:boolean
  value:Settings; change:(v:Settings)=>void
  saveRules:RuleProps['save']; saveSettings:()=>void
  connected:boolean; editable:boolean; notice:string
}

export function Preferences({section,value,change,saveRules,saveSettings,busy,connected,editable,changed,notice}:PreferenceProps) {
  const items = ['监测范围','异常记录','保留期限']
  const [selected,setPart] = useState(items[0])
  const part = items.includes(selected) ? selected : items[0]
  const keywords = section==='关键词'
  if (!section) return null
  return <div className={section==='设置' ? 'rd-settings-layout' : 'rd-keywords'}>
    {section==='设置' && <>
      <nav className="rd-settings-nav" aria-label="监控设置" role="tablist" aria-orientation="vertical"
        onKeyDown={event => {
          const buttons = event.currentTarget.querySelectorAll('button')
          const index = Array.from(buttons).findIndex(button => button === event.target)
          if (index < 0) return
          const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1
            : event.key === 'ArrowDown' ? (index + 1) % buttons.length
            : event.key === 'ArrowUp' ? (index + buttons.length - 1) % buttons.length : -1
          if (next < 0) return
          event.preventDefault()
          buttons[next].focus()
          buttons[next].click()
        }}>
        {items.map(key => (
          <button type="button" role="tab" key={key} aria-selected={part === key}
            id={'rd-tab-' + key} aria-controls="rd-settings-panel" tabIndex={part === key ? 0 : -1} disabled={busy}
            onClick={() => setPart(key)}>{key}</button>
        ))}
      </nav>
      <select className="rd-settings-select" aria-label="监控设置" value={part} disabled={busy}
        onChange={event => setPart(event.currentTarget.value)}>
        {items.map(key => <option key={key} value={key}>{key}</option>)}
      </select>
    </>}
    <div className={'rd-pref-panel'+(keywords?' rd-keywords':'')} id="rd-settings-panel"
      role={section==='设置'?'tabpanel':undefined} aria-labelledby={section==='设置'?'rd-tab-' + part:undefined}>
      {keywords ?
        <fieldset className="rd-settings" disabled={busy || !connected || !editable}
          onKeyDownCapture={e=>{if (busy && e.key==='Escape') e.preventDefault()}}>
          {!connected && <p className="rd-alert" role="status">监控服务暂不可用</p>}
          <Keywords rules={value.rules} save={saveRules} busy={busy} editable={editable}/>
        </fieldset> :
        <fieldset className="rd-settings" disabled={busy || !editable}>
          <Monitoring value={value} change={change} editable={editable} part={part}/>
          {editable ? <div className="rd-actions">
            <span role="status">{!connected ? '监控服务暂不可用' : notice}</span>
            <button className="rd-btn strong" disabled={!connected || !changed} onClick={saveSettings}>
              {busy ? '保存中…' : '保存'}</button>
          </div> : !connected && <p className="rd-alert" role="status">监控服务暂不可用</p>}
        </fieldset>}
    </div>
  </div>
}

function Keywords({rules,save,busy,editable}:RuleProps & {editable:boolean}) {
  const [edit,setEdit]=useState<Editing>()
  const [blocked,setBlocked]=useState<{index:number;message:string}>()
  async function toggleRule(index:number) {
    const next=rules.map((g,j)=>index===j?{...g,enabled:!g.enabled}:g)
    const message=conflict(next[index],next)
    if (message) return setBlocked({index,message})
    setBlocked(undefined)
    const error=await save(next)
    if (error) setBlocked({index,message:error})
  }
  return <>
    <div className="rd-line"><h2>检测关键词</h2>
      {editable ? <button className="rd-btn" disabled={rules.length>=24}
        onClick={()=>setEdit({index:rules.length})}><Icon name="Plus"/>添加</button> : <small>只读</small>}</div>
    <div className="rd-scroll" tabIndex={0} role="region" aria-label="关键词分组列表"><table className="rd-rules"><thead><tr>
      <th>分组</th><th>关键词或句子</th><th>检测位置</th><th>{editable?'启用':'状态'}</th>{editable && <th>操作</th>}</tr></thead>
      <tbody>{rules.map((r,i)=><tr key={r.name}><td>{r.name}</td>
        <td>{entries(r).map(({phrase,replacement})=><span className="rd-word" key={phrase}>{phrase}
          {replacement && <><span className="rd-arrow"> → </span>{replacement}</>}</span>)}
          {blocked?.index===i && <p role="alert">{blocked.message}</p>}</td>
        <td>{r.scope.join('、')}</td><td>{editable ? <Switch on={r.enabled} label={r.name} toggle={()=>toggleRule(i)}/> : r.enabled?'已启用':'已停用'}</td>
        {editable && <td><button aria-label={'编辑'+r.name} onClick={()=>setEdit({index:i})}><Icon name="Pencil"/></button>
          <button aria-label={'删除'+r.name} onClick={()=>setEdit({index:i,remove:true})}><Icon name="Trash2"/></button></td>}</tr>)}</tbody></table></div>
    {!rules.length && <p className="rd-empty">尚未添加关键词或句子</p>}
    {editable && edit && <Editor edit={edit} rules={rules} busy={busy} save={save}
      close={()=>{setBlocked(undefined);setEdit(undefined)}}/>}
  </>
}

function Monitoring({value,change,editable,part}:Pick<PreferenceProps,'value'|'change'|'editable'> & {part:string}) {
  const toggle = (key:'model'|'web'|'tools'|'record'|'check',label:string) =>
    <div className="rd-field">{label}{editable ? <Switch label={label} on={value[key]} toggle={()=>change({...value,[key]:!value[key]})}/>
      : <span>{value[key]?'已启用':'已停用'}</span>}</div>
  const choice = (key:'roll'|'keep',label:string,values:number[]) =>
    <div className="rd-field">{label}{editable ? <Pick name={label} options={values} format={v=>v+' 天'} value={value[key]}
      change={v=>change({...value,[key]:v})}/> : <span>{value[key]} 天</span>}</div>
  if (part==='监测范围') return <>
    <h2>监测范围<small>{editable?'所有账号':'所有账号 · 只读'}</small></h2>
    {toggle('model','模型请求')}{toggle('web','浏览器请求')}{toggle('tools','工具调用')}
  </>
  if (part==='异常记录') return <>
    <h2>异常记录</h2>
    {toggle('record','自动记录异常')}{toggle('check','识别异常 HTML 网页')}
  </>
  return <>
    <h2>保留期限</h2>
    {value.record && choice('keep','异常明细',[1,3,7,14])}
    {choice('roll','请求统计与命中记录',[14,30,90])}
    <div className="rd-field">词元汇总<span>长期保留</span></div>
  </>
}
