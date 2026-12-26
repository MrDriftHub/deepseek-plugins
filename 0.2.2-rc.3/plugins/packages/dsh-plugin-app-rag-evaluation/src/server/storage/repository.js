import { aggregate, groups } from '../reports/dashboard.js'
import { ensure } from '../protocol.js'

const scoreKinds = new Map([['全文分','text'],['向量分','vector'],['排序分','fusion'],['重排分','rerank']])
const errors = {
  unavailable: '期望文档不存在或已不可访问', timeout: '检索超时',
  index: '索引尚未就绪或检索配置已变更', search: '检索服务执行失败',
}
const configFields = ['embeddingModel','dimension','textCandidates','vectorCandidates','fusion','vectorWeight','rerankModel']

/** @param {import('../../contracts/persistence.js').EvaluationPersistenceV1} provider */
export function openStore(provider) {
  ensure(provider?.version === 1 && typeof provider.open === 'function', 503, 'unavailable')
  return provider.open({ ensure, aggregate, groups, scoreKinds, errors, configFields })
}
