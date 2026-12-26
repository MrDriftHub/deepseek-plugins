// This database only exists for one collection and has no published port or host storage.
import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'

const secret = () => randomBytes(32).toString('hex')
const docker = (args, options) => execFileSync('docker', args, {
  encoding: 'utf8', timeout: 30000, ...options,
}).trim()

export function withPostgres(image, collect) {
  if (!/^[A-Za-z0-9][A-Za-z0-9./_:@-]*$/.test(image)) throw Error('Invalid local PostgreSQL image')
  const password = secret()
  const id = docker([
    'run', '--detach', '--rm', '--pull=never', '--network=none',
    '--tmpfs=/var/lib/postgresql/data:rw,nosuid,nodev,size=384m',
    '--env=PGDATA=/var/lib/postgresql/data', '--env=POSTGRES_DB=plugin_qa',
    '--env=POSTGRES_PASSWORD', image,
  ], { env: { ...process.env, POSTGRES_PASSWORD: password } })
  if (!/^[a-f0-9]{64}$/.test(id)) throw Error('Expected a disposable PostgreSQL container ID')
  try {
    // The temporary initdb server only listens on a local socket. Wait for TCP
    // on the final server before creating our empty schema and handing it to DSH.
    docker(['exec', id, 'sh', '-ec', `
      until pg_isready -q -h 127.0.0.1 -U postgres -d plugin_qa; do sleep 0.25; done
      psql -X -U postgres -d plugin_qa -v ON_ERROR_STOP=1 -c 'CREATE SCHEMA dsh'
    `])
    return collect('container:' + id, {
      DSH_PERSISTENCE_POSTGRES_URL: 'postgresql://postgres:' + password + '@127.0.0.1:5432/plugin_qa',
      DSH_SETTINGS_ENCRYPTION_KEY: secret(),
      DSH_DATABASE_TOOL_ENCRYPTION_KEY: secret(),
    })
  } finally {
    docker(['rm', '--force', id])
  }
}
