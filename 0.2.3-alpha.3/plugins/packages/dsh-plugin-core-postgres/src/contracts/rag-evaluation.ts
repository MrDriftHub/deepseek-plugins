/** persistence.ragEvaluation — records, result pages and owner-scoped run transitions. */
type Row = Record<string, unknown>
type Owner = { owner: string }
type Scope = Owner & { libraries: ReadonlyMap<string, unknown>; libraryId?: string }
type Question = Row & { id: string; revision: string; query: string; libraryId: string; documentId: string }
type Run = Row & Owner & { id: string }
interface Questions {
  existing(scope: Scope, documentId: string): Promise<Row[]>
  options(owner: string, libraries: string[], filter: Row): Promise<Row>
  documents(owner: string, libraries: string[]): Promise<Row[]>
  previous(owner: string, libraries: string[], filter: Row, revision: string): Promise<Row[]>
  select(owner: string, libraries: string[], filter: Row): Promise<{rows: Question[]; eligible: number}>
  counts(scope: Scope): Promise<Row>
  list(scope: Scope): Promise<Question[]>
  get(id: string, owner: Owner): Promise<Question | undefined>
  addBatch(questions: (Question & Owner)[], scope: Scope & { signal: AbortSignal; check(): void }): Promise<void>
  put(id: string, question: Question & Owner, previous?: { revision: string }): Promise<void>
  delete(id: string, owner: Owner, revision: string): Promise<void>
}
interface Runs {
  list(scope: Owner): Promise<Run[]>
  get(id: string, scope: Owner): Promise<Run | undefined>
  recover(): Promise<void>
  begin(run: Run, questions: Question[], config: Row): Promise<void>
  running(id: string, sequence: number): Promise<void>
  record(run: Run, sequence: number, row: Row, raw?: Row): Promise<void>
  finish(run: Run): Promise<void>
  delete(id: string, scope: Owner): Promise<void>
}
export interface EvaluationRepository {
  table(name: 'questions'): Questions
  table(name: 'runs'): Runs
  page(scope: Scope, input: Row, task: Run | null, names: (scope: Scope, refs: Row[]) => Promise<ReadonlyMap<string, string>>): Promise<Row>
  dashboard(scope: Scope, input: Row, range: Row): Promise<Row>
  source(owner: string, id: string): Promise<(Row & { scope: { libraryIds: string[] } }) | undefined>
  replay(owner: string, id: string, strategy: string): Promise<Question[]>
  close(): Promise<void>
}
export interface EvaluationPersistenceV1 {
  readonly version: 1
  open(rules: {
    ensure(condition: unknown, status: number, code: string): void
    groups(run: Run): Row[]
    aggregate(scope: Scope, dates: string[], items: Row[], frequent: Row[], limits: number[], hasHistory: boolean): Row
    scoreKinds: ReadonlyMap<string,string>
    errors: Record<string,string>
    configFields: readonly string[]
  }): Promise<EvaluationRepository>
}
