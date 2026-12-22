import type { PoolClient } from 'pg'
import type { Storage } from './iam.js'

export async function revision(client: PoolClient, store: Storage, domain: string): Promise<number> {
  const { rows } = await client.query(`SELECT revision FROM ${store.tables.revisions}
    WHERE namespace=$1 AND domain=$2 FOR SHARE`, [store.namespace, domain])
  return Number(rows[0].revision)
}

export async function advance(client: PoolClient, store: Storage, domain: string, previous: number, next: number) {
  const result = await client.query(`UPDATE ${store.tables.revisions} SET revision=revision+1
    WHERE namespace=$1 AND domain=$2 AND revision=$3 AND revision+1=$4`, [store.namespace, domain, previous, next])
  if (!result.rowCount) throw Object.assign(new Error('conflict'), { status: 409 })
}

type Values = (string | number | null)[]

// All identifiers come from the adapter. Only values from changed rows go over the wire.
export async function syncRows(client: PoolClient, namespace: string, table: string, keys: string[],
  columns: string[], before: Values[], after: Values[]) {
  const key = (row: Values) => JSON.stringify(row.slice(0, keys.length))
  const previous = new Map(before.map(row => [key(row), row]))
  const updates = after.filter(row => {
    const id = key(row)
    const old = previous.get(id)
    previous.delete(id)
    return !old || row.some((value, i) => value !== old[i])
  })
  const keyNames = keys.join(',')
  async function batches(rows: Values[], prefix: string, query: (values: string) => string) {
    for (let i = 0; i < rows.length; i += 250) {
      const params: Values = [namespace]
      const values = rows.slice(i, i + 250).map(row =>
        '(' + prefix + row.map(value => '$' + params.push(value)).join(',') + ')').join(',')
      await client.query(query(values), params)
    }
  }
  const removed = [...previous.values()].map(row => row.slice(0, keys.length))
  await batches(removed, '', values => `DELETE FROM ${table} WHERE namespace=$1 AND (${keyNames}) IN (${values})`)
  const fields = [...keys, ...columns].join(',')
  const set = columns.map(name => name + '=excluded.' + name).join(',')
  await batches(updates, '$1,', values => `INSERT INTO ${table} (namespace,${fields})
    VALUES ${values} ON CONFLICT (namespace,${keyNames}) DO UPDATE SET ${set}`)
}
