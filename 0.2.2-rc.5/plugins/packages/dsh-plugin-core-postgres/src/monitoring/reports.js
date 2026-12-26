import { listFailures } from './exceptions.js'

const fields = `day_no AS day,flow,source_name AS name,category,http_status AS status,error_code AS code,
  page_kind AS page,size_range AS size,content_kinds AS kinds,content_sources AS sources,
  matched_groups AS groups,matched_positions AS positions`

export async function hitDetail(db, {id,when,failure,includeFailure}) {
  const {scope,pool,tables:{daily,failures}}=db
  const sql=failure
    ? `SELECT hit_details,raw_fields FROM ${failures} WHERE scope=$1 AND day_no=$2 AND id=$3`
    : `SELECT COALESCE(f.hit_details,d.hit_details) AS hit_details,
          COALESCE(f.raw_fields-'request',d.raw_fields) AS raw_fields FROM ${daily} d
        LEFT JOIN ${failures} f ON $4 AND f.scope=d.scope AND f.owner_id=d.owner_id AND f.day_no=d.day_no AND f.id=$3::uuid
        WHERE d.scope=$1 AND d.day_no=$2 AND d.bucket=$3::uuid::text AND cardinality(d.matched_groups)>0`
  const {rows}=await pool.query(sql,failure?[scope,when,id]:[scope,when,id,includeFailure])
  return rows[0]
}

export async function hits(db, {start,end,cutoff,selectedDay,flow,group,pageSize,offset}) {
  const {scope,pool,tables:{daily}}=db
  const matched=`FROM ${daily} WHERE scope=$1 AND day_no>$2 AND day_no<=$3 AND ($4=0 OR day_no=$4)
    AND cardinality(matched_groups)>0 AND ($5='' OR flow=$5)
    AND ($6='' OR $6::text COLLATE "C" = ANY(matched_groups))
    AND (occurred_at IS NULL OR occurred_at<=$7)`
  // Read the page and its total at one snapshot, including when the offset is past the last row.
  // Pre-v3 buckets have no timestamp; each represents its original count and mean duration.
  const result=await pool.query(`SELECT (SELECT count(*)::float8 ${matched}) AS count,
    COALESCE(json_agg(p ORDER BY p.day DESC,p.at DESC NULLS LAST,p.id),'[]') AS rows
    FROM (SELECT bucket AS id,day_no AS day,event_count::float8 AS count,
      (extract(epoch FROM occurred_at)*1000)::float8 AS at,
      elapsed_ms::float8/NULLIF(timed_count,0) AS ms,
      flow,source_name AS name,category,matched_groups AS groups,matched_positions AS positions
      ${matched}
      ORDER BY day_no DESC,occurred_at DESC NULLS LAST,bucket LIMIT $8 OFFSET $9) p`,
  [scope,start,end,selectedDay,flow,group,new Date(cutoff),pageSize,offset])
  return {...result.rows[0],until:cutoff}
}

export async function read(db, {today,keep,roll,days,flow,kind,group,view,...query}) {
  const result={today,totals:[],users:[],failures:[],count:0,sessions:0}
  const {scope,pool,tables:{daily}}=db
  const where=`scope=$1 AND day_no>$2 AND day_no<=$3 AND ($4='' OR flow=$4)
    AND ($5='' OR $5=ANY(content_kinds))
    AND ($6='' OR $6::text COLLATE "C" = ANY(matched_groups))`
  const filters=retention=>[scope,today-Math.min(days,retention),today,flow,kind,group]
  if (view!=='failures') {
    // One snapshot for all counters. Never return raw owner ids or session hashes.
    const {rows:[summary]}=await pool.query(`WITH filtered AS (
        SELECT ${fields},owner_id,session_hash,event_count,elapsed_ms,timed_count
        FROM ${daily} WHERE ${where}
      ), totals AS (
        SELECT day,flow,name,category,status,code,page,size,kinds,sources,groups,positions,
          sum(event_count)::float8 AS count,sum(elapsed_ms)::float8 AS elapsed,sum(timed_count)::float8 AS timed
        FROM filtered GROUP BY 1,2,3,4,5,6,7,8,9,10,11,12
      ), users AS (
        SELECT g.name,count(DISTINCT owner_id)::int AS active
        FROM filtered CROSS JOIN LATERAL unnest(groups) AS g(name) GROUP BY g.name
      )
      SELECT count(DISTINCT (owner_id,session_hash)) FILTER (WHERE session_hash<>'')::int AS sessions,
        coalesce((SELECT json_agg(t) FROM totals t),'[]') AS totals,
        coalesce((SELECT json_agg(u) FROM users u),'[]') AS users FROM filtered`,filters(roll))
    Object.assign(result,summary)
  }
  if (view!=='charts') {
    Object.assign(result,await listFailures(db,{...query,fields,where,filters:filters(keep)}))
  }
  return result
}
