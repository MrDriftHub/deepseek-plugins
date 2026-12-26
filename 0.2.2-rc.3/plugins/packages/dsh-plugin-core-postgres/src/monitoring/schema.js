
const tables = ['meta','daily','failures','activity','runtime','tokens','token_days']
const schemaVersion = 4
const occurrenceColumn = 'occurred_at timestamptz'
const detailCheck = `CHECK (hit_details IS NULL OR (
  jsonb_typeof(hit_details->'items')='array' AND jsonb_typeof(hit_details->'limited')='boolean'
) IS TRUE)`
const detailColumn = 'hit_details jsonb'
// Keep full text out of the excerpt object so older readers and summary
// queries do not inadvertently load it.
const rawCheck = "CHECK (raw_fields IS NULL OR (jsonb_typeof(raw_fields->'raw')='array') IS TRUE)"

export function detailExtensions({daily,failures}) {
  return [
    [daily,'monitoring_hit_detail','(scope,day_no,bucket) WHERE cardinality(matched_groups)>0'],
    [failures,'monitoring_failure_detail','(scope,id)'],
  ].map(([table,name,keys])=>({
    table,name,
    indexSql:`CREATE INDEX ${name} ON ${table} ${keys}`,
  }))
}

function hitIndex(daily) {
  return `CREATE INDEX monitoring_daily_hits ON ${daily}
    (scope,owner_id,day_no DESC,occurred_at DESC NULLS LAST,bucket)
    WHERE cardinality(matched_groups)>0`
}
function names(schema) {
  if (!/^[a-zA-Z_][a-zA-Z0-9_-]{0,62}$/.test(schema) || /^(pg_|information_schema$)/i.test(schema)) {
    throw new Error('Invalid diagnostics schema')
  }
  return Object.fromEntries(tables.map(key => [key,`"${schema}"."monitoring_${key}"`]))
}

const dimensions = `
  scope uuid NOT NULL, owner_id text NOT NULL, day_no integer NOT NULL,
  session_hash text NOT NULL, flow text NOT NULL, source_name text NOT NULL,
  category text NOT NULL, http_status smallint NOT NULL CHECK (http_status BETWEEN 0 AND 599),
  error_code text NOT NULL, page_kind text NOT NULL, size_range text NOT NULL,
  content_kinds text[] NOT NULL, content_sources text[] NOT NULL,
  matched_groups text[] NOT NULL, matched_positions text[] NOT NULL`

function schemaSql({meta,daily,failures}) {
  return `
    CREATE TABLE ${meta} (
      scope uuid PRIMARY KEY, version integer NOT NULL, writer uuid NOT NULL
    );
    CREATE TABLE ${daily} (${dimensions},
      bucket text NOT NULL, event_count bigint NOT NULL, timed_count bigint NOT NULL, elapsed_ms bigint NOT NULL,
      ${occurrenceColumn}, ${detailColumn} ${detailCheck}, raw_fields jsonb ${rawCheck},
      PRIMARY KEY(scope,owner_id,day_no,bucket)
    );
    CREATE INDEX monitoring_daily_flow ON ${daily}(scope,owner_id,flow,day_no);
    ${hitIndex(daily)};
    CREATE TABLE ${failures} (${dimensions},
      id uuid NOT NULL, occurred_at timestamptz NOT NULL, elapsed_ms bigint, body_bytes bigint,
      truncated boolean NOT NULL, mime text NOT NULL, fields jsonb NOT NULL CHECK(jsonb_typeof(fields)='array'),
      ${detailColumn} ${detailCheck}, raw_fields jsonb ${rawCheck},
      PRIMARY KEY(scope,owner_id,id)
    );
    CREATE INDEX monitoring_recent ON ${failures}(scope,owner_id,occurred_at DESC,id);
    CREATE INDEX monitoring_category ON ${failures}(scope,owner_id,category,day_no);
    CREATE INDEX monitoring_cleanup ON ${failures}(scope,day_no);
    CREATE INDEX monitoring_daily_cleanup ON ${daily}(scope,day_no);
    ${detailExtensions({daily,failures}).map(d=>d.indexSql).join(';')};`
}

const requestColumns = ['request_errors','request_ms','request_timed'].map(name=>name+' bigint NOT NULL DEFAULT 0')
const sampleColumns = [
  'net_rx double precision','net_tx double precision','inflight integer','peak integer',
  'latency double precision','pool_total integer','pool_idle integer','pool_waiting integer',
]

export function platformSql({activity,runtime}) {
  return `
    CREATE TABLE ${activity} (
      scope uuid NOT NULL, day_no integer NOT NULL, owner_id text NOT NULL,
      model bigint NOT NULL, web bigint NOT NULL, tools bigint NOT NULL,
      errors bigint NOT NULL, hits bigint NOT NULL, reported bigint NOT NULL,
      input_tokens bigint NOT NULL, output_tokens bigint NOT NULL,
      ${requestColumns.join(',')},
      PRIMARY KEY(scope,day_no,owner_id)
    );
    CREATE TABLE ${runtime} (
      scope uuid NOT NULL, minute bigint NOT NULL,
      process_cpu double precision, process_rss bigint, container_cpu double precision,
      cpu_limit double precision, container_memory bigint, memory_limit bigint,
      disk_available bigint, disk_total bigint, pending integer NOT NULL,
      dropped bigint NOT NULL, failed bigint NOT NULL,
      ${sampleColumns.join(',')},
      PRIMARY KEY(scope,minute)
    );`
}

export const tokenCounters = [
  'request_count','reported_count','cache_reported_count','cache_write_reported_count',
  'input_tokens','output_tokens','cache_read_tokens','cache_miss_tokens','cache_write_tokens',
]
export function tokenSql({tokens}) {
  return `CREATE TABLE ${tokens} (
    scope uuid NOT NULL, day_no integer NOT NULL, model_name text NOT NULL,
    ${tokenCounters.map(name=>name+' bigint NOT NULL CHECK ('+name+'>=0)').join(',\n    ')},
    PRIMARY KEY(scope,day_no,model_name),
    CHECK (reported_count<=request_count AND cache_reported_count<=reported_count
      AND cache_write_reported_count<=reported_count),
    CHECK (cache_read_tokens+cache_miss_tokens<=input_tokens
      AND cache_read_tokens+cache_write_tokens<=input_tokens)
  )`
}

// Presence marks a monitored calendar day, even without model traffic. Only
// the balance from before per-model accounting lives in these counters.
export const tokenDayCounters = ['requests','reported','input_tokens','output_tokens']
export function tokenDaysSql({token_days}) {
  return `CREATE TABLE ${token_days} (
    scope uuid NOT NULL, day_no integer NOT NULL,
    ${tokenDayCounters.map(name=>name+' bigint NOT NULL DEFAULT 0 CHECK ('+name+'>=0)').join(',\n    ')},
    PRIMARY KEY(scope,day_no),
    CHECK (reported<=requests)
  )`
}

export function globalIndexes({daily,failures}) {
  return `
    CREATE INDEX IF NOT EXISTS monitoring_global_hits ON ${daily}
      (scope,day_no DESC,occurred_at DESC NULLS LAST,bucket)
      WHERE cardinality(matched_groups)>0;
    CREATE INDEX IF NOT EXISTS monitoring_global_recent ON ${failures}
      (scope,occurred_at DESC,id);`
}

// Called under the monitoring schema advisory lock. IF NOT EXISTS alone
// still fires DDL event triggers. Submit only absent relations, in order.
export async function installMissing(client, definitions) {
  const {rows}=await client.query(`SELECT name FROM unnest($1::text[]) AS objects(name)
    WHERE to_regclass(name) IS NOT NULL`,[Object.keys(definitions)])
  const present=new Set(rows.map(row=>row.name))
  for (const [name,sql] of Object.entries(definitions)) {
    if (!present.has(name)) await client.query(sql)
  }
}

export { names, schemaSql, schemaVersion }
