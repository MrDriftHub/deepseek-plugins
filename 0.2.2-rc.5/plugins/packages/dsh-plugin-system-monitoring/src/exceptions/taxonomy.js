// Wire keys are independent of UI labels. Historical categories remain queryable.
export const origins = Object.freeze({
  web:'浏览器', server:'服务端', model:'模型', tools:'工具',
  database:'数据库', ssh:'SSH', plugin:'插件', background:'后台任务',
})
export const levels = ['提示','警告','错误','严重']
export const recoveries = Object.freeze({unknown:'恢复情况未知',retrying:'重试中',failed:'未恢复',recovered:'已恢复'})
export const categories = ['连接异常','超时异常','响应异常','异常网页','服务异常','限流异常','模型异常','工具异常','数据库异常','配置异常','资源异常','内部异常','未知异常']
