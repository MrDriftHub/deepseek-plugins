// The navigation permission grants no data by itself. Each page has its own
// key, shared by the navigation bar and the server's request checks.
export const pages = {
  dashboard:'监控概览', requests:'请求监控', tokens:'词元监控', keywords:'关键词监控',
  users:'用户分析', server:'服务器性能', service:'服务性能', exceptions:'异常监控',
  audit:'安全审计', trajectory:'轨迹跟踪', settings:'设置',
}
export const permissions = {
  id:'monitoring',label:'监控中心',children:[
    {id:'view',label:'监控中心',type:'page'},
    ...Object.entries(pages).map(([id,label])=>({
      id,label: ['audit','trajectory'].includes(id) ? label+'（全站查看与下载）' : label,type:'page',
    })),
  ],
}

/** @param {(key: string) => boolean} can */
export function monitoringAccess(can) {
  const entry=can('monitoring.view')===true
  const allowed=key=>entry && can('monitoring.'+key)===true
  const tabs=Object.keys(pages).filter(allowed)
  return {
    visible:tabs.length>0, tabs,
    dashboard:allowed('dashboard'), requests:allowed('requests'), keywords:allowed('keywords'), tokens:allowed('tokens'),
    exceptions:allowed('exceptions'), raw:allowed('exceptions') || allowed('requests') || allowed('keywords'),
    settings:allowed('settings'), edit:allowed('settings') || allowed('keywords'),
    audit:allowed('audit'),
    trajectory:allowed('trajectory'),
  }
}
