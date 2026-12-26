/**
 * Declaration of the Node surface the plugin's Host half uses.
 *
 * The Host runs inside the DSH installation, which provides Node itself; the
 * plugin declares the members it calls instead of installing `@types/node`.
 */

declare module 'node:http' {
  export interface IncomingMessage extends AsyncIterable<Buffer> {
    readonly method?: string
    readonly url?: string
    readonly headers: Record<string, string | undefined>
  }

  export interface ServerResponse {
    readonly destroyed: boolean
    readonly writableEnded: boolean
    writeHead(status: number, headers?: Record<string, string | number>): void
    end(body?: string): void
    once(event: 'close', listener: () => void): void
    off(event: 'close', listener: () => void): void
  }
}

declare interface Buffer {
  readonly length: number
  toString(encoding?: string): string
}

declare const Buffer: {
  from(data: string | readonly number[] | ArrayBuffer | Buffer): Buffer
  concat(chunks: readonly Buffer[]): Buffer
  byteLength(value: string): number
}

declare const console: {
  log(...values: unknown[]): void
  warn(...values: unknown[]): void
  error(...values: unknown[]): void
}

declare const process: { readonly env: Record<string, string | undefined> }

declare class URL {
  constructor(input: string, base?: string)
  readonly host: string
  readonly pathname: string
}

declare class Event {
  readonly target: EventTarget | null
}

declare class AbortSignal {
  static timeout(milliseconds: number): AbortSignal
  static abort(reason?: unknown): AbortSignal
  readonly aborted: boolean
  readonly reason: unknown
  throwIfAborted(): void
  addEventListener(type: 'abort', listener: (event: Event) => void, options?: { once?: boolean }): void
  removeEventListener(type: 'abort', listener: (event: Event) => void): void
}

declare class AbortController {
  readonly signal: AbortSignal
  abort(reason?: unknown): void
}

declare class EventTarget {}

declare module 'node:crypto' { export function randomUUID(): string }
