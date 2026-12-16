import type {Settings} from './api'

export const sections = ['数据库连接','关键词','设置'] as const
export type Section = typeof sections[number]
export type ConfigSection = Exclude<Section,'数据库连接'>

// The API saves the whole server configuration in one revision. Only apply
// edits from the submitted tab, leaving the other tab's draft in the browser.
export function applyTab(base:Settings, edited:Settings, section:ConfigSection):Settings {
  return section==='关键词' ? {...base,rules:edited.rules} : {...edited,rules:base.rules}
}

export function changedTabs(base:Settings, edited:Settings) {
  return {
    关键词:JSON.stringify(base.rules)!==JSON.stringify(edited.rules),
    设置:(Object.keys(base) as (keyof Settings)[]).some(k=>k!=='rules' && base[k]!==edited[k]),
  }
}
