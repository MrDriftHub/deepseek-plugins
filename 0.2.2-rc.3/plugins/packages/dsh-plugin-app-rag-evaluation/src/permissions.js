// A plugin-local contract shared by the Web client and the Host.
export const permissions = {
  id: 'rag-evaluation', label: '知识库测评', children: [
    { id: 'view', type: 'page', label: '知识库测评' },
    { id: 'dashboard', type: 'page', label: '测评概览' },
    { id: 'questions', type: 'page', label: '测评数据集' },
    { id: 'tasks', type: 'page', label: '测评任务' },
    { id: 'report', type: 'page', label: '测评报告' },
    { id: 'retrieval', type: 'page', label: '检索' },
    { id: 'indexing', type: 'page', label: '索引' },
    { id: 'reading', type: 'page', label: '读取' },
    { id: 'settings', type: 'page', label: '设置' },
  ],
}

/** @param {(key: string) => boolean} can */
export function evaluationAccess(can) {
  const view = can(permissions.id + '.view') === true
  const allowed = key => view && can(permissions.id + '.' + key) === true
  const dashboard = allowed('dashboard')
  const questions = allowed('questions')
  const tasks = allowed('tasks')
  const report = allowed('report')
  const retrieval = allowed('retrieval')
  const indexing = allowed('indexing')
  const reading = allowed('reading')
  const monitor = retrieval || indexing || reading
  return {
    visible: dashboard || questions || tasks || report || monitor,
    dashboard, questions, tasks, report, monitor, retrieval, indexing, reading,
    settings: allowed('settings'),
    edit: questions, generate: questions,
    create: tasks, cancel: tasks, removeRun: tasks,
  }
}
