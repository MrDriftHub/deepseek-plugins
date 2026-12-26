import { storageId } from '../session/storage-id.js'

/** @returns {import('../contracts/trajectory.js').MonitoringTrajectory} */
export function trajectory(db) {
  const namespace = db.source.namespace
  const sessions = db.source.table('sessions')
  const events = db.source.table('session_events')
  const read = async (sql, args) => (await db.pool.query(sql, [namespace, ...args])).rows
  const chat = `(event->>'type' = 'assistant/message' OR
    (event->>'type' = 'user/message' AND event#>>'{data,source,kind}' = 'user'))`

  return Object.freeze({
    // The monitoring module authorizes site-wide access. An empty selection never means all.
    async sessions(ids) {
      if (ids !== null && !ids.length) return []
      const rows = await read(`SELECT s.id AS storage, s.header->>'id' AS id, s.header->>'createdAt' AS created,
          s.next_seq AS count, last_event.event->>'time' AS updated,
          (SELECT e.event#>>'{data,title}' FROM ${events} e
           WHERE e.namespace=s.namespace AND e.session_id=s.id AND e.event->>'type'='session/title'
           ORDER BY e.seq DESC LIMIT 1) AS title
        FROM ${sessions} s LEFT JOIN ${events} last_event
          ON last_event.namespace=s.namespace AND last_event.session_id=s.id AND last_event.seq=s.next_seq-1
        WHERE s.namespace=$1 AND s.header->>'origin' IS NULL
          ${ids === null ? '' : 'AND s.id=ANY($2::text[])'}`, ids === null ? [] : [ids.map(storageId)])
      return rows.filter(r => typeof r.id==='string' && storageId(r.id)===r.storage).map(r=>({
        id:r.id, created:Number(r.created), updated:Number(r.updated??r.created), title:r.title, count:Number(r.count),
      }))
    },

    // Narrow only plain text bodies. Concatenate adjacent text blocks as the
    // UI does. Generated labels and formatted tool arguments are matched by
    // the caller against the same redacted projection used for display.
    async *candidates(ids, text) {
      if (!ids.length) return
      const keys = new Map(ids.map(id=>[storageId(id), id]))
      let after = ['', -1]
      for (;;) {
        const rows = await read(`WITH messages AS (
            SELECT session_id,seq,event,
              CASE event->>'type'
                WHEN 'user/message' THEN event#>'{data,content}'
                WHEN 'assistant/message' THEN event#>'{data,message,content}'
                WHEN 'tool/result' THEN event#>'{data,message,content}'
              END AS blocks
            FROM ${events}
            WHERE namespace=$1 AND session_id=ANY($2::text[]) AND (session_id,seq)>($3::text,$4::bigint)
              AND (${chat} OR event->>'type' IN ('tool/call','tool/result','tool/ptc-dispatch-start',
                'tool/ptc-dispatch','turn/end','command/run','session/title'))
          )
          SELECT session_id,seq,event FROM messages
          WHERE blocks IS NULL OR event#>'{data,error}' IS NOT NULL OR (
            SELECT bool_or(b->>'type' IN ('image','file','tool-call'))
              OR strpos(lower(string_agg(b->>'text','' ORDER BY ord) FILTER (WHERE b->>'type'='text')), lower($5))>0
            FROM json_array_elements(blocks) WITH ORDINALITY AS content(b,ord)
          )
          ORDER BY session_id,seq LIMIT 64`, [[...keys.keys()], ...after, text])
        if (!rows.length) return
        yield rows.map(r=>({id:keys.get(r.session_id), seq:Number(r.seq), event:r.event}))
        if (rows.length < 64) return
        const last = rows.at(-1)
        after = [last.session_id,last.seq]
      }
    },

    async page({id, until, offset, limit, chat: onlyChat}) {
      const key = storageId(id)
      const where = `namespace=$1 AND session_id=$2 AND seq<$3`
      // A durable prefix is immutable. Appends do not move pages during a download.
      if (!onlyChat) {
        const rows = await read(`SELECT seq::float8 AS seq,event FROM ${events}
          WHERE ${where} AND seq>=$4 ORDER BY seq LIMIT $5`, [key, until, offset, limit])
        return {count:until,rows}
      }
      const rows = await read(`SELECT seq::float8 AS seq,event,count(*) OVER () AS total FROM ${events}
        WHERE ${where} AND ${chat} ORDER BY seq OFFSET $4 LIMIT $5`, [key,until,offset,limit])
      return {count:Number(rows[0]?.total??0), rows:rows.map(({seq,event})=>({seq,event}))}
    },
  })
}
