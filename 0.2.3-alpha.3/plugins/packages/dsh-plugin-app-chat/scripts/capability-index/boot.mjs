import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'
import { createRequire } from 'node:module'

if (process.env.DSH_INDEX_DISPOSABLE !== '1' || process.env.DSH_HOME !== '/tmp/index-home') throw Error('Disposable host only')
const version = createRequire(import.meta.url)('@deepseek-ai/dsh/package.json').version
if (version !== '0.2.3-alpha.3') throw Error('Unsupported DSH release ' + version)
const bundles = JSON.parse(process.argv[2])
const profile = '/tmp/index-home/profiles/web'
mkdirSync(profile, { recursive: true })
symlinkSync('/opt/dsh/node_modules', '/tmp/node_modules')
const installed = '/opt/dsh/installed/node_modules'
if (existsSync(installed)) symlinkSync(installed, profile + '/node_modules')
writeFileSync(profile + '/package.json', JSON.stringify({ name: 'dsh-profile-web', private: true, dsh: { profile: { bundles } } }))
const child = spawn('dsh', ['--profile', 'web', '--patch', '/opt/dsh/collect/collect.patch.yml',
  '--port', '39628', '--no-open'], { stdio: 'ignore' })
const file = '/tmp/model-capabilities.json'
try {
  const deadline = Date.now() + 30000
  let previous, readyAt, settled
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw Error('Isolated DSH failed to start')
    await sleep(200)
    if (!existsSync(file)) continue
    if (!readyAt) {
      const response = await fetch('http://127.0.0.1:39628/', { redirect: 'manual', signal: AbortSignal.timeout(1000) }).catch(() => null)
      if (!response) continue
      await response.body?.cancel()
      if (response.status >= 400 && response.status !== 401) continue
      readyAt = Date.now()
    }
    const current = readFileSync(file, 'utf8')
    if (previous !== current) { previous = current; readyAt = Date.now(); continue }
    if (Date.now() - readyAt < 1000) continue
    settled = current
    break
  }
  if (!settled) throw Error('Timed out settling plugin registrations')
  process.stdout.write(settled)
} finally {
  child.kill('SIGTERM')
  child.unref()
}
