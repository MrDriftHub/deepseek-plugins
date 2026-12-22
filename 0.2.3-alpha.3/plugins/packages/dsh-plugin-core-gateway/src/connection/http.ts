import type { ServerResponse } from 'node:http'

export class HttpError extends Error {
  constructor(readonly code: string, readonly status: number) { super(code) }
}

export const ingressKeyHeader = 'x-dsh-ingress-key'

export function json(response: ServerResponse, status: number, value: object, extra: Record<string, string> = {}): void {
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store',
    'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', ...extra,
  })
  response.end(JSON.stringify(value))
}
