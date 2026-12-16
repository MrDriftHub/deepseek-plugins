
const tables = ['meta','settings','groups','patterns','daily','failures','activity','runtime','tokens','token_days']
const schemaVersion = 3
const replacementColumn = 'replacement varchar(512) CHECK(length(replacement)>0)'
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
    [daily,'request_diag_hit_detail','(scope,day_no,bucket) WHERE cardinality(matched_groups)>0'],
    [failures,'request_diag_failure_detail','(scope,id)'],
  ].map(([table,name,keys])=>({
    table,name,
    // Existing rows are NULL. Enforce the shape on writes without rescanning historical data.
    columnSql:`ALTER TABLE ${table} ADD COLUMN ${detailColumn}, ADD ${detailCheck} NOT VALID`,
    rawSql:`ALTER TABLE ${table} ADD COLUMN raw_fields jsonb, ADD ${rawCheck} NOT VALID`,
    indexSql:`CREATE INDEX ${name} ON ${table} ${keys}`,
  }))
}

function hitIndex(daily) {
  return `CREATE INDEX request_diag_daily_hits ON ${daily}
    (scope,owner_id,day_no DESC,occurred_at DESC NULLS LAST,bucket)
    WHERE cardinality(matched_groups)>0`
}
function names(schema) {
  if (!/^[a-zA-Z_][a-zA-Z0-9_]{0,62}$/.test(schema) || /^(pg_|information_schema$)/i.test(schema)) {
    throw new Error('Invalid diagnostics schema')
  }
  return Object.fromEntries(tables.map(key => [key,`"${schema}"."request_diag_${key}"`]))
}

const dimensions = `
  scope uuid NOT NULL, owner_id text NOT NULL, day_no integer NOT NULL,
  session_hash text NOT NULL, flow text NOT NULL, source_name text NOT NULL,
  category text NOT NULL, http_status smallint NOT NULL CHECK (http_status BETWEEN 0 AND 599),
  error_code text NOT NULL, page_kind text NOT NULL, size_range text NOT NULL,
  content_kinds text[] NOT NULL, content_sources text[] NOT NULL,
  matched_groups text[] NOT NULL, matched_positions text[] NOT NULL`

function schemaSql({meta,settings,groups,patterns,daily,failures}) {
  return `
    CREATE TABLE ${meta} (
      singleton boolean PRIMARY KEY DEFAULT TRUE CHECK(singleton),
      scope uuid NOT NULL UNIQUE, version integer NOT NULL, writer uuid NOT NULL
    );
    CREATE TABLE ${settings} (
      scope uuid NOT NULL, owner_id text NOT NULL, revision uuid NOT NULL,
      model boolean NOT NULL, web boolean NOT NULL, tools boolean NOT NULL, record boolean NOT NULL,
      check_html boolean NOT NULL, fragment_length integer NOT NULL CHECK(fragment_length IN (0,128,256,512)),
      keep_days integer NOT NULL CHECK(keep_days IN (1,3,7,14)),
      roll_days integer NOT NULL CHECK(roll_days IN (14,30,90)), updated_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY(scope,owner_id)
    );
    CREATE TABLE ${groups} (
      scope uuid NOT NULL, owner_id text NOT NULL, group_no smallint NOT NULL,
      name varchar(32) NOT NULL, positions text[] NOT NULL, enabled boolean NOT NULL,
      PRIMARY KEY(scope,owner_id,group_no), UNIQUE(scope,owner_id,name),
      FOREIGN KEY(scope,owner_id) REFERENCES ${settings}(scope,owner_id) ON DELETE CASCADE
    );
    CREATE TABLE ${patterns} (
      scope uuid NOT NULL, owner_id text NOT NULL, group_no smallint NOT NULL,
      line_no smallint NOT NULL, phrase varchar(512) NOT NULL CHECK(length(phrase)>0),
      ${replacementColumn},
      PRIMARY KEY(scope,owner_id,group_no,line_no),
      FOREIGN KEY(scope,owner_id,group_no) REFERENCES ${groups}(scope,owner_id,group_no) ON DELETE CASCADE
    );
    CREATE TABLE ${daily} (${dimensions},
      bucket text NOT NULL, event_count bigint NOT NULL, timed_count bigint NOT NULL, elapsed_ms bigint NOT NULL,
      ${occurrenceColumn}, ${detailColumn} ${detailCheck}, raw_fields jsonb ${rawCheck},
      PRIMARY KEY(scope,owner_id,day_no,bucket)
    );
    CREATE INDEX request_diag_daily_flow ON ${daily}(scope,owner_id,flow,day_no);
    ${hitIndex(daily)};
    CREATE TABLE ${failures} (${dimensions},
      id uuid NOT NULL, occurred_at timestamptz NOT NULL, elapsed_ms bigint, body_bytes bigint,
      truncated boolean NOT NULL, mime text NOT NULL, fields jsonb NOT NULL CHECK(jsonb_typeof(fields)='array'),
      ${detailColumn} ${detailCheck}, raw_fields jsonb ${rawCheck},
      PRIMARY KEY(scope,owner_id,id)
    );
    CREATE INDEX request_diag_recent ON ${failures}(scope,owner_id,occurred_at DESC,id);
    CREATE INDEX request_diag_category ON ${failures}(scope,owner_id,category,day_no);
    CREATE INDEX request_diag_cleanup ON ${failures}(scope,day_no);
    CREATE INDEX request_diag_daily_cleanup ON ${daily}(scope,day_no);
    ${detailExtensions({daily,failures}).map(d=>d.indexSql).join(';')};`
}

const requestColumns = ['request_errors','request_ms','request_timed'].map(name=>name+' bigint NOT NULL DEFAULT 0')
const sampleColumns = [
  'net_rx double precision','net_tx double precision','inflight integer','peak integer',
  'latency double precision','pool_total integer','pool_idle integer','pool_waiting integer',
]

// Additive tables. The six account tables and their v3 reader stay compatible.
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

export function extendPlatformSql({activity,runtime}) {
  return `
    ALTER TABLE ${activity} ADD COLUMN ${requestColumns.join(', ADD COLUMN ')};
    ALTER TABLE ${runtime} ADD COLUMN ${sampleColumns.join(', ADD COLUMN ')};`
}

// Provider usage before this extension was aggregated per account, without a model
// or a cache breakdown. Never distribute those totals across individual models.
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

// Both tables include per-model requests. Subtract them exactly once, before
// activity expires, and ignore balances that cannot represent legacy usage.
export function backfillTokenDaysSql({token_days,activity,tokens}) {
  return `INSERT INTO ${token_days} (scope,day_no,requests,reported,input_tokens,output_tokens)
    SELECT $1,day_no,requests,reported,input_tokens,output_tokens
    FROM (
      SELECT day_no,sum(requests) AS requests,sum(reported) AS reported,
        sum(input_tokens) AS input_tokens,sum(output_tokens) AS output_tokens
      FROM (
        SELECT day_no,model AS requests,reported,input_tokens,output_tokens
        FROM ${activity} WHERE scope=$1 AND model>0
        UNION ALL
        SELECT day_no,-request_count,-reported_count,-input_tokens,-output_tokens
        FROM ${tokens} WHERE scope=$1
      ) deltas GROUP BY day_no
    ) balance
    WHERE requests>0 AND reported BETWEEN 0 AND requests
      AND input_tokens>=0 AND output_tokens>=0
      AND (reported>0 OR (input_tokens=0 AND output_tokens=0))
    ON CONFLICT(scope,day_no) DO NOTHING`
}

export function globalIndexes({daily,failures}) {
  return `
    CREATE INDEX IF NOT EXISTS request_diag_global_hits ON ${daily}
      (scope,day_no DESC,occurred_at DESC NULLS LAST,bucket)
      WHERE cardinality(matched_groups)>0;
    CREATE INDEX IF NOT EXISTS request_diag_global_recent ON ${failures}
      (scope,occurred_at DESC,id);`
}

// Daily stores weighted buckets, including historical hits recorded before individual timestamps.
// Only activity has provider usage, so never overwrite its reported count or token columns.
export function backfillActivitySql({daily,activity}) {
  return `
    INSERT INTO ${activity}
      (scope,day_no,owner_id,model,web,tools,errors,hits,reported,input_tokens,output_tokens,
        request_errors,request_ms,request_timed)
    SELECT scope,day_no,owner_id,
      coalesce(sum(event_count) FILTER (WHERE flow=$2),0),
      coalesce(sum(event_count) FILTER (WHERE flow=$3),0),
      coalesce(sum(event_count) FILTER (WHERE flow=$4),0),
      coalesce(sum(event_count) FILTER (WHERE category<>''),0),
      coalesce(sum(event_count) FILTER (WHERE cardinality(matched_groups)>0),0),
      0,0,0,
      coalesce(sum(event_count) FILTER (WHERE flow IN ($2,$3) AND category<>''),0),
      coalesce(sum(elapsed_ms) FILTER (WHERE flow IN ($2,$3)),0),
      coalesce(sum(timed_count) FILTER (WHERE flow IN ($2,$3)),0)
    FROM ${daily} WHERE scope=$1 GROUP BY scope,day_no,owner_id
    ON CONFLICT(scope,day_no,owner_id) DO UPDATE SET
      model=excluded.model,web=excluded.web,tools=excluded.tools,errors=excluded.errors,hits=excluded.hits,
      request_errors=excluded.request_errors,request_ms=excluded.request_ms,request_timed=excluded.request_timed`
}

export { names, schemaSql, schemaVersion, replacementColumn, occurrenceColumn, hitIndex }
