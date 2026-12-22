import type { Account, Session, Device, Deletion, AccountWrite } from '../contracts/authentication.js'
import type { Storage } from '../database/iam.js'

export function authentication(store: Storage) {
  const { tables: t, namespace: ns } = store
  return {
    load: () => store.run(async client => {
      const users: [string, Account | Deletion][] = []
      const sessions: [string, Session][] = []
      const accounts = await client.query(`SELECT a.*,c.version AS credential_version,c.algorithm,c.salt,c.digest
        FROM ${t.accounts} a LEFT JOIN ${t.credentials} c ON a.namespace=c.namespace AND a.id=c.account_id
        WHERE a.namespace=$1 ORDER BY a.created_at,a.id`, [ns])
      for (const r of accounts.rows) users.push([r.id, {
        id: r.id, username: r.username, displayName: r.display_name, createdAt: Number(r.created_at),
        password: { algorithm: r.algorithm, salt: r.salt, digest: r.digest },
        credentialVersion: Number(r.credential_version), version: Number(r.version), disabled: r.disabled,
        role: r.role, approval: r.approval, settingsAccess: r.settings_access,
        ...(r.reviewed_at == null ? {} : { reviewedAt: Number(r.reviewed_at) }),
      }])
      const deleted = await client.query(`SELECT id,version FROM ${t.deletions} WHERE namespace=$1`, [ns])
      for (const r of deleted.rows) users.push([r.id, { id: r.id, version: Number(r.version), format: 'account-deletion-v1' }])
      const logins = await client.query(`SELECT * FROM ${t.sessions} WHERE namespace=$1 ORDER BY created_at,id`, [ns])
      for (const r of logins.rows) sessions.push([r.token_hash, {
        id: r.id, userId: r.account_id, credentialVersion: Number(r.credential_version),
        authorizationVersion: Number(r.authorization_version), createdAt: Number(r.created_at),
        expiresAt: Number(r.expires_at), ...(r.desktop_browser ? { desktopBrowser: true as const } : {}),
      }])
      return { users, sessions }
    }),
    saveUser: (u: Account, options?: AccountWrite) => store.transaction(async token => {
      const client = store.client(token)
      await client.query(`INSERT INTO ${t.accounts}
        (namespace,id,username,display_name,created_at,disabled,settings_access,role,approval,version,reviewed_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
        ON CONFLICT (namespace,id) DO UPDATE SET
          username=excluded.username,display_name=excluded.display_name,disabled=excluded.disabled,
          settings_access=excluded.settings_access,role=excluded.role,approval=excluded.approval,
          version=excluded.version,reviewed_at=excluded.reviewed_at`,
      [ns,u.id,u.username,u.displayName,u.createdAt,u.disabled,u.settingsAccess,u.role,u.approval,u.version,u.reviewedAt])
      await client.query(`INSERT INTO ${t.credentials} AS c (namespace,account_id,version,algorithm,salt,digest)
        VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (namespace,account_id) DO UPDATE SET
        version=excluded.version,algorithm=excluded.algorithm,salt=excluded.salt,digest=excluded.digest
        WHERE c.version<>excluded.version`, [ns,u.id,u.credentialVersion,u.password.algorithm,u.password.salt,u.password.digest])
      if (options?.revokeSessions) {
        await client.query(`DELETE FROM ${t.sessions} WHERE namespace=$1 AND account_id=$2`, [ns, u.id])
      }
      await options?.stage?.(token)
    }),
    deleteUser: (record: Deletion) => store.run(async client => {
      const deleted = await client.query(`DELETE FROM ${t.accounts}
        WHERE namespace=$1 AND id=$2 AND disabled AND version=$3`, [ns,record.id,record.version - 1])
      if (deleted.rowCount !== 1) throw new Error('Account changed before deletion')
      await client.query(`INSERT INTO ${t.deletions} (namespace,id,version) VALUES ($1,$2,$3)`, [ns,record.id,record.version])
    }),
    saveSession: (hash: string, s: Session) => store.run(async client => {
      await client.query(`INSERT INTO ${t.sessions}
        (namespace,token_hash,id,account_id,credential_version,authorization_version,created_at,expires_at,desktop_browser)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
        ON CONFLICT (namespace,token_hash) DO UPDATE SET desktop_browser=excluded.desktop_browser`,
      [ns,hash,s.id,s.userId,s.credentialVersion,s.authorizationVersion,s.createdAt,s.expiresAt,!!s.desktopBrowser])
    }),
    removeSessions: (hashes: string[]) => store.run(async client => {
      await client.query(`DELETE FROM ${t.sessions} WHERE namespace=$1 AND token_hash=ANY($2::text[])`, [ns,hashes])
    }),
    loadBinding: () => store.run(async client => {
      const { rows } = await client.query(`SELECT user_id,bound_at FROM ${t.bindings} WHERE namespace=$1`, [ns])
      return rows.length ? { userId: String(rows[0].user_id), boundAt: Number(rows[0].bound_at) } : null
    }),
    saveBinding: (binding: { userId: string; boundAt: number }) => store.run(async client => {
      await client.query(`INSERT INTO ${t.bindings} (namespace,user_id,bound_at) VALUES ($1,$2,$3)`,
        [ns,binding.userId,binding.boundAt])
    }),
    loadDevices: () => store.run(async client => {
      const { rows } = await client.query(`SELECT d.*,ARRAY(
        SELECT b.session_id FROM ${t.browsers} b WHERE b.namespace=d.namespace AND b.token_hash=d.token_hash
        ORDER BY b.position) AS browsers FROM ${t.devices} d WHERE d.namespace=$1`, [ns])
      return rows.map((r): [string, Device] => [r.token_hash, {
        deviceId: r.device_id, sessionId: r.session_id, browserSessionIds: r.browsers,
      }])
    }),
    saveDevice: (hash: string, device: Device) => store.run(async client => {
      await client.query(`INSERT INTO ${t.devices} (namespace,token_hash,device_id,session_id) VALUES ($1,$2,$3,$4)
        ON CONFLICT (namespace,token_hash) DO UPDATE SET device_id=excluded.device_id,session_id=excluded.session_id`,
      [ns,hash,device.deviceId,device.sessionId])
      await client.query(`DELETE FROM ${t.browsers} WHERE namespace=$1 AND token_hash=$2`, [ns,hash])
      await client.query(`INSERT INTO ${t.browsers} (namespace,token_hash,session_id,position)
        SELECT $1,$2,id,ord FROM unnest($3::uuid[]) WITH ORDINALITY AS link(id,ord)`,
      [ns,hash,device.browserSessionIds ?? []])
    }),
    removeDevice: (hash: string) => store.run(async client => {
      await client.query(`DELETE FROM ${t.devices} WHERE namespace=$1 AND token_hash=$2`, [ns,hash])
    }),
  }
}
