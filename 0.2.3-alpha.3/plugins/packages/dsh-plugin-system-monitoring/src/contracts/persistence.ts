export interface MonitoringSettings {
  model: boolean; web: boolean; tools: boolean; record: boolean; check: boolean
  length: number; keep: number; roll: number
  rules: { name: string; words: string[]; enabled: boolean; scope: string[]
    replacements?: {phrase: string; replacement: string}[] }[]
}
interface Retention { globalOwner: string; today: number; defaults: {keep: number; roll: number} }
interface PageQuery { selectedDay: number; flow: string; group: string; pageSize: number; offset: number }
type Row = Record<string, unknown>
export interface MonitoringEvent {
  eventId?: string; origin?: string; severity?: string; recovery?: string
  causeId?: string; requestId?: string; traceId?: string; spanId?: string; parentSpanId?: string
  runId?: string; endReason?: string; message?: string; attempt?: number; operationId?: string
  owner: string; day: number; sessionHash: string; scope: string; flow: string; name: string
  status: number; code: string; page: string; size: string; kinds: string[]; sources: string[]
  groups: string[]; positions: string[]; at: number; category: string; ms: number | null
  bytes: number | null; limited: boolean; record: boolean; id: string | null; limit: number; mime: string
  usage?: { input: number; output: number; cacheRead?: number; cacheWrite?: number }
  hit: Row | null; detail: Row | null; original?: Row | null; failureFields?: Row | null
}
export interface MonitoringHandle {
  readonly scope: string
  readonly trajectory: import('./trajectory.js').MonitoringTrajectory
  readonly audit: {
    append(record: Row): Promise<void>
    list(query: {search: string; result: string; category: string; actorType?: string; days?: number; relatedSession?: string; pageSize: number; offset: number}): Promise<{rows: Row[]; count: number}>
    get(id: string): Promise<Row | undefined>
    batch(before?: string): Promise<Row[]>
    trace(traceId: string): Promise<Row[]>
    traceBatch(traceId: string, after: string, until: string): Promise<Row[]>
  }
  poolStats(): { totalCount: number; idleCount: number; waitingCount: number }
  close(): Promise<void>
  loadSettings(owner: string): Promise<(MonitoringSettings & {revision: string}) | undefined>
  saveSettings(change: {
    owner: string; revision: string; next: {revision: string; value: MonitoringSettings}; retention?: Retention
  }, authorized: () => boolean): Promise<void>
  prune(retention: Retention, beforeMinute: number): Promise<void>
  recover(input: {owner: string; causeId: string; at: number; recovery?: string}): Promise<void>
  record(event: MonitoringEvent): Promise<void>
  hitDetail(query: { id: string; when: number; failure: boolean; includeFailure: boolean }):
    Promise<{hit_details: Row | null; raw_fields: Row | null} | undefined>
  hits(query: PageQuery & {start: number; end: number; cutoff: number}):
    Promise<{rows: Row[]; count: number; until: number}>
  read(query: PageQuery & {today: number; keep: number; roll: number; days: number; kind: string
    origin?: string; severity?: string; recovery?: string
    category: string; search: string; view: 'all' | 'charts' | 'failures'}):
    Promise<{today: number; totals: Row[]; users: Row[]; failures: Row[]; count: number; sessions: number}>
  recordRuntime(sample: {markDay: boolean; minute: number; today: number; m: Row
    pending: number; dropped: number; failed: number; svc: Row}): Promise<void>
  readPlatform(query: {today: number; minute: number; days: number; hours: number; step: number
    globalOwner: string; roll: number}): Promise<Row>
  readTokens(query: {monthly: boolean; from: number; to: number}):
    Promise<{first: number | null; history: Row[] | null; daily: Row[] | null}>
}
export interface MonitoringPersistenceV1 {
  readonly version: 1
  open(): Promise<MonitoringHandle>
}
