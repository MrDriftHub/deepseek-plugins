/** Copy owned by the standalone trajectory page. */
export const PAGE_NS = 'trajectory.page'

/** Chinese page dictionary. */
export const pageZh = {
  title: '轨迹跟踪',
  back: '返回对话',
  loading: '正在加载会话轨迹…',
  none: '还没有打开过会话',
  noneDetail: '打开一个会话后，可在这里查看它的轨迹。',
  blank: '这个会话还没有轨迹',
  blankDetail: '发送消息后，执行过程会显示在这里。',
  loadFailed: '页面加载失败',
  recent: '最近打开的会话',
} as const

/** Page copy keys shared by every supported dictionary. */
export type PageKey = keyof typeof pageZh

/** English page dictionary. */
export const pageEn: Record<PageKey, string> = {
  title: 'Trajectory',
  back: 'Back to conversation',
  loading: 'Loading conversation trajectory…',
  none: 'No conversation has been opened',
  noneDetail: 'Open a conversation to view its trajectory here.',
  blank: 'This conversation has no trajectory yet',
  blankDetail: 'Its execution will appear here after you send a message.',
  loadFailed: 'Page failed to load',
  recent: 'Most recently opened conversation',
}

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** Standalone trajectory navigation and empty states. */
    'trajectory.page': PageKey
  }
}
