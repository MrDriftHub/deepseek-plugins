export class RagError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}
export function requireValue(ok, status, message) {
  if (!ok) throw new RagError(status, message)
}
export function string(value, max, label) {
  requireValue(
    typeof value === 'string' && value.trim().length > 0 && value.trim().length <= max,
    400,
    '请检查' + label,
  )
  return value.trim()
}
export function choice(value, options, label) {
  requireValue(options.includes(value), 400, '请检查' + label)
  return value
}
