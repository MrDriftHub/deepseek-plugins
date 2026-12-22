import { defaults } from '../services/store.js'
import { monitoringAccess } from '../../permissions.js'

// The Web collector runs for every live account, even if the panel is hidden.
// Keep indices stable for evidence validation while omitting disabled words,
// group labels, tool-only rules, and retention settings.
export function browserRuntime({ revision, value }, connected) {
  const { web, check, record } = value
  const rules = value.rules.map(rule => {
    const scope = rule.enabled && web
      ? rule.scope.filter(position => ['请求体','错误信息','响应正文'].includes(position)) : []
    if (scope.length) return { enabled:true, scope, words:rule.words, replacements:rule.replacements }
    if (rule.enabled && rule.replacements?.length) {
      return { enabled:true, scope:['请求体'], words:rule.replacements.map(item => item.phrase), replacements:rule.replacements }
    }
    return { enabled:false, scope:[], words:[] }
  })
  return { revision, value:{web,check,record,rules}, connected, captureRaw:true, captureRequest:true }
}

export function forPeer(ctx, peer) {
  const authorize = ctx.get('access.authorize')
  return monitoringAccess(key => authorize?.can(peer, key))
}

export function permitted(access, body) {
  switch (body.action) {
    case 'init': return access.visible
    case 'save': return body.section === 'keywords' ? access.keywords : access.settings
    case 'platform': return access.tabs.includes(body.page)
    case 'tokens': return access.tokens
    case 'hits': return (access.requests || access.keywords)
    case 'hitDetail': return body.failure ? access.exceptions : (access.requests || access.keywords)
    case 'read':
      if (body.query.view === 'charts') return (access.requests || access.keywords)
      if (body.query.view === 'failures') return access.exceptions
      return (access.requests || access.keywords) && access.exceptions
    default: return false
  }
}

export function panelView(access, settings, connected) {
  const { revision, value } = settings
  return {
    revision, platform:access.dashboard,
    connected, editable:access.edit,
    groups:(access.requests || access.keywords) || access.exceptions ? value.rules.map(rule => rule.name) : [],
    // Only fields belonging to an authorized tab cross the account boundary.
    ...(access.edit && { value: {
      ...(access.settings ? value : defaults), rules: access.keywords ? value.rules : [],
    } }),
  }
}

// CPU and pool samples share storage, but viewing one graph does not grant
// access to the other series or to daily user activity.
export function platformView(result,page) {
  const {today,active,daily,minute,step,history,latest}=result
  if (page==='users') return {today,active,daily}
  const fields = page==='service'
    ? ['inflight','peak','latency','poolTotal','poolIdle','poolWaiting','pending','dropped','failed']
    : ['netRx','netTx','diskAvailable','diskTotal','processCpu','processRss','containerCpu','containerMemory','cpuLimit','memoryLimit']
  const sample = row => Object.fromEntries(['minute','slot',...fields].filter(k=>k in row).map(k=>[k,row[k]]))
  const resources={minute,step,history:history.map(sample),latest:latest && sample(latest)}
  return page==='dashboard' ? {today,active,daily,...resources} : resources
}
