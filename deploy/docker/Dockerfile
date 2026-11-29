# syntax=docker/dockerfile:1
FROM node:24-bookworm-slim

WORKDIR /opt/dsh

RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates openssh-client tar \
 && rm -rf /var/lib/apt/lists/* \
 && install -d -m 0700 -o node -g node /var/lib/dsh /home/node/.ssh

RUN npm install --omit=dev --no-save --no-package-lock \
      @deepseek-ai/dsh@0.2.2-rc.3 pnpm@11.28.5 \
 && npm cache clean --force

RUN <<'EOF'
cat > /opt/dsh/start.mjs <<'JS'
import { spawnSync } from 'node:child_process'
import { accessSync, constants, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { networkInterfaces } from 'node:os'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'

try {
  const origin = new URL(process.env.DSH_AUTH_PUBLIC_ORIGIN ?? '')
  if (origin.protocol !== 'https:' || origin.href !== `${origin.origin}/`) {
    throw new Error('DSH_AUTH_PUBLIC_ORIGIN must be an HTTPS site origin without a path')
  }

  const ipv4 = Object.values(networkInterfaces()).flat()
    .filter(address => address.family === 'IPv4' && !address.internal)
  if (ipv4.length !== 1) throw new Error('Connect the container to one IPv4 bridge network')

  const profileDir = join(process.env.DSH_HOME, 'profiles', 'web')
  const manifest = JSON.parse(readFileSync(join(profileDir, 'package.json'), 'utf8'))
  const selected = manifest.dsh?.profile?.bundles
  if (!Array.isArray(selected) || !selected.includes('@deepseek-ai/dsh-base') || !selected.includes('@deepseek-ai/dsh-web-app')) {
    throw new Error('Web Profile must select @deepseek-ai/dsh-base and @deepseek-ai/dsh-web-app')
  }
  for (const [name, spec] of Object.entries(manifest.dependencies ?? {})) {
    if (!spec.startsWith('file:./bundles/')) continue
    try {
      accessSync(join(profileDir, spec.slice('file:'.length)), constants.R_OK)
    } catch (error) {
      throw new Error(`Cannot read external Bundle ${name}: ${spec}`, { cause: error })
    }
  }

  // The shipped artifacts need no build step. Only approved native dependencies may run their scripts.
  const workspace = join(profileDir, 'pnpm-workspace.yaml')
  if (!existsSync(workspace)) {
    writeFileSync(workspace, `autoInstallPeers: false
allowBuilds:
  '@deepseek-ai/dsh-subprocess-local': false
  '@google/genai': false
  cpu-features: false
  esbuild: true
  koffi: true
  node-pty: true
  protobufjs: false
  ssh2: false
`, { flag: 'wx' })
  }

  const require = createRequire(import.meta.url)
  const installAnchor = require.resolve('@deepseek-ai/dsh/package.json')
  const cli = join(dirname(installAnchor), 'lib', 'bin.js')
  const install = spawnSync(process.execPath, [cli, 'plugin', '--profile', 'web', 'install', '--no-frozen-lockfile'], { stdio: 'inherit' })
  if (install.error) throw install.error
  if (install.status !== 0) throw new Error(`Web Profile install failed (${install.signal ?? install.status})`)

  const appBoot = createRequire(installAnchor).resolve('@deepseek-ai/dsh-app-boot')
  const { loadProfileDirectory } = await import(pathToFileURL(appBoot).href)
  const { layers, skippedBundles } = loadProfileDirectory('dsh', profileDir, installAnchor)
  const loaded = new Set(layers.map(layer => layer.packageName))
  if (skippedBundles.length > 0) {
    throw new Error(skippedBundles.map(({ packageName, reason }) => `${packageName}: ${reason}`).join('\n'))
  }
  for (const name of selected) {
    if (!loaded.has(name)) throw new Error(`Web Profile did not load the selected Bundle ${name}`)
  }

  const args = [cli, '--profile', 'web', '--host', ipv4[0].address, '--port', '3080',
    '--public-url', origin.origin, '--trusted-host', origin.host, '--no-open']
  process.execve(process.execPath, [process.execPath, ...args], process.env)
} catch (error) {
  console.error(`dsh-server: ${error.message}`)
  process.exitCode = 1
}
JS
EOF

ENV DSH_HOME=/var/lib/dsh HOME=/home/node NODE_ENV=production
ENV PATH=/opt/dsh/node_modules/.bin:$PATH
USER node
EXPOSE 3080
ENTRYPOINT ["node", "/opt/dsh/start.mjs"]
