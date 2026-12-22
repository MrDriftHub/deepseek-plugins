/** Read-only views of the current namespace's durable session log. No Session activation. */
export interface TrajectorySession {
  id: string
  created: number
  updated: number
  title: string | null
  count: number
}
export interface TrajectoryRow { seq: number; event: unknown }
export interface MonitoringTrajectory {
  sessions(ids: readonly string[] | null): Promise<TrajectorySession[]>
  candidates(ids: readonly string[], text: string): AsyncIterable<Array<TrajectoryRow & {id:string}>>
  page(query: {id: string; until: number; offset: number; limit: number; chat: boolean}):
    Promise<{count: number; rows: TrajectoryRow[]}>
}
