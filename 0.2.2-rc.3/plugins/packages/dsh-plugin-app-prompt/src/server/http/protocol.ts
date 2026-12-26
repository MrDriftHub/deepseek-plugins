import type { IncomingMessage, ServerResponse } from 'node:http'
import { HttpError } from './error.js'
import { EnhanceError } from '../optimization/generate.js'

/** Read a JSON object body under a byte ceiling; an empty body is an empty object. */
export async function readBody(req: IncomingMessage, maxBytes: number): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > maxBytes) throw new HttpError(413, 'too_large', '请求体超过上限')
    chunks.push(Buffer.from(chunk))
  }
  const text = Buffer.concat(chunks).toString('utf8').trim()
  if (text === '') return {}
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    throw new HttpError(400, 'invalid_body', '请求体不是合法 JSON')
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new HttpError(400, 'invalid_body', '请求体必须是 JSON 对象')
  }
  return value as Record<string, unknown>
}

export function writeJson(res: ServerResponse, status: number, value: unknown): void {
  if (res.destroyed) return
  const body = JSON.stringify(value)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(body),
  })
  res.end(body)
}

export function failure(res: ServerResponse, status: number, code: string, error: string): void {
  writeJson(res, status, { ok: false, code, error })
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError')
}

/** Map a thrown failure to the response the client renders. */
export function failFromError(res: ServerResponse, error: unknown): void {
  if (error instanceof HttpError) {
    failure(res, error.status, error.code, error.message)
    return
  }
  if (error instanceof EnhanceError) {
    const status = error.code === 'llm_error' ? 502
      : error.code === 'aborted' ? 499
        : 422
    failure(res, status, error.code, error.message)
    return
  }
  if (isAbortError(error)) {
    const timedOut = error instanceof Error && error.name === 'TimeoutError'
    failure(res, timedOut ? 504 : 499, timedOut ? 'timeout' : 'aborted', timedOut ? '请求超时，请重试' : '请求已取消')
    return
  }
  console.error('[app-prompt] unexpected failure', error instanceof Error ? error.name : 'unknown')
  failure(res, 500, 'internal_error', '优化服务内部错误')
}


export async function readChanges(req: IncomingMessage) {
  if (req.headers['content-type']?.split(';')[0]?.trim().toLowerCase() !== 'application/json') {
    throw new HttpError(415, 'invalid_content_type', '请使用 JSON')
  }
  return readBody(req, 400 * 1024)
}
