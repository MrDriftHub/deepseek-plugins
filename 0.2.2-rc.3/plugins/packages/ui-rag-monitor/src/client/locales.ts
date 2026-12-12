import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots'

export const NS = 'ui-rag-monitor'

export const zh = {
  open: '监测', title: 'RAG 监测', back: '返回', refresh: '刷新', type: '监测类型',
  search: '检索', index: '索引', read: '读取', period: '时间范围',
  '1h': '近 1 小时', '24h': '近 24 小时', '7d': '近 7 天',
  status: '状态', all: '全部状态', success: '成功', degraded: '降级', failed: '失败', cancelled: '已取消',
  total: '请求次数', rate: '成功率', rateHint: '成功和降级完成的请求占全部请求的比例',
  average: '平均耗时', p95: 'P95 耗时', p95Hint: '95% 的请求耗时不超过此值',
  time: '时间', source: '来源', mode: '检索模式', returned: '返回片段', duration: '耗时',
  strategy: '分块策略', chunks: '分块数', vectors: '向量数', reused: '复用分块',
  characters: '读取字符数', hasMore: '后续正文', yes: '有', no: '无', reusedYes: '是', reusedNo: '否',
  details: '详情', request: '请求 ID', stage: '结束阶段', failedAt: '失败阶段', fallback: '降级阶段',
  timings: '分阶段耗时', candidates: '候选数', dimension: '向量维度', range: '检索范围',
  web: '网页', tool: '聊天工具', evaluation: '公开服务', import: '导入', background: '后台任务',
  library: '库内检索', filtered: '指定范围', enabled: '已启用的库', hybrid: '混合检索',
  prepare: '准备', loadChunks: '读取分块', original: '读取原件', parse: '文档解析', chunk: '文本分块',
  saveText: '保存正文', saveChunks: '保存分块', connect: '连接向量存储', register: '登记索引',
  publish: '发布索引', superseded: '任务已替换', authorize: '权限校验', scope: '范围校验',
  text: '全文检索', embedding: '向量化', vector: '向量检索', writeVector: '写入向量',
  fusion: '融合', hydrate: '加载片段', rerank: '重排', finalize: '结果整理',
  fixed: '固定长度', recursive: '递归', 'parent-child': '父子文档', separator: '分隔符',
  token: 'Token', semantic: '语义', structure: '文档结构',
  empty: '暂无监测记录', none: '没有符合条件的记录', denied: '无权查看监测记录', error: '监测记录加载失败',
  records: '共 {count} 条', size: '每页 {count} 条', previous: '上一页', next: '下一页', page: '页码',
}
export type Key = keyof typeof zh
export type Translate = TranslateNS<typeof NS>

export const en: Record<Key, string> = {
  open: 'Monitor', title: 'RAG monitoring', back: 'Back', refresh: 'Refresh', type: 'Activity',
  search: 'Search', index: 'Indexing', read: 'Reads', period: 'Period',
  '1h': 'Last hour', '24h': 'Last 24 hours', '7d': 'Last 7 days',
  status: 'Status', all: 'All statuses', success: 'Succeeded', degraded: 'Degraded', failed: 'Failed', cancelled: 'Cancelled',
  total: 'Requests', rate: 'Success rate', rateHint: 'Share of requests completed, including those with fallbacks',
  average: 'Mean latency', p95: 'P95 latency', p95Hint: '95% of requests completed within this time',
  time: 'Time', source: 'Source', mode: 'Search mode', returned: 'Results', duration: 'Duration',
  strategy: 'Splitting', chunks: 'Chunks', vectors: 'Vectors', reused: 'Reused chunks',
  characters: 'Characters read', hasMore: 'More text', yes: 'Yes', no: 'No', reusedYes: 'Yes', reusedNo: 'No',
  details: 'Details', request: 'Request ID', stage: 'Last stage', failedAt: 'Failed stage', fallback: 'Fallback stages',
  timings: 'Stage latency', candidates: 'Candidates', dimension: 'Dimensions', range: 'Search scope',
  web: 'Web', tool: 'Chat tool', evaluation: 'Public API', import: 'Import', background: 'Background',
  library: 'Single library', filtered: 'Selected range', enabled: 'Enabled libraries', hybrid: 'Hybrid',
  prepare: 'Preparation', loadChunks: 'Load chunks', original: 'Load file', parse: 'Parsing', chunk: 'Splitting',
  saveText: 'Save text', saveChunks: 'Save chunks', connect: 'Connect vector store', register: 'Register index',
  publish: 'Publish index', superseded: 'Superseded', authorize: 'Authorization', scope: 'Scope check',
  text: 'Full text', embedding: 'Embedding', vector: 'Vector search', writeVector: 'Write vectors',
  fusion: 'Fusion', hydrate: 'Load passages', rerank: 'Reranking', finalize: 'Finalize',
  fixed: 'Fixed length', recursive: 'Recursive', 'parent-child': 'Parent-child', separator: 'Separator',
  token: 'Token', semantic: 'Semantic', structure: 'Structure',
  empty: 'No monitoring records yet', none: 'No matching records', denied: 'Access denied', error: 'Could not load records',
  records: '{count} records', size: '{count} per page', previous: 'Previous', next: 'Next', page: 'Page',
}

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap { [NS]: Key }
}
