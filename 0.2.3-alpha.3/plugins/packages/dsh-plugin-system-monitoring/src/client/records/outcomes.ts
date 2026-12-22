const reasons:Record<string,string>={
  success:'成功',failure:'失败',denied:'权限拒绝',cancelled:'主动取消',
  validation:'校验未通过',timeout:'超时',interrupted:'意外中断',
}
export function endReasonLabel(value?:string) {
  return value && (reasons[value] ?? value)
}
