import { readdirSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
for (const file of readdirSync(new URL('../src/server/', import.meta.url), { recursive: true })) {
  if (file.endsWith('.js'))
    execFileSync(process.execPath, ['--check', 'src/server/' + file], { stdio: 'inherit' })
}
