import { build } from 'esbuild'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve, sep } from 'node:path'

const { name } = JSON.parse(await readFile('package.json', 'utf8'))
const check = process.argv.includes('--check')
const options = { bundle: true, metafile: true, write: false, charset: 'utf8' }
const data = new Set(['ordinary-chat-policy.json', 'plugin-capabilities.json'].map(file => resolve(file)))
const clientModules = ['react', 'react/jsx-runtime', 'react-dom', '@deepseek-ai/dsh-client-ui-primitives']
const client = await build({
  ...options, entryPoints: ['src/client/index.tsx'], target: 'chrome92',
  platform: 'browser', format: 'cjs', jsx: 'automatic', external: clientModules,
})
const host = await build({
  ...options, entryPoints: ['src/server/index.js'], platform: 'node', format: 'esm', target: 'node24', external: ['@deepseek-ai/dsh-scope'],
})
for (const output of [client, host]) {
  for (const file of Object.keys(output.metafile.inputs)) {
    if (!resolve(file).startsWith(resolve('src') + sep) && !(output === host && data.has(resolve(file)))) {
      throw Error('Unexpected input ' + file)
    }
  }
  for (const { imports } of Object.values(output.metafile.outputs)) {
    for (const item of imports) {
      if (output === client ? !clientModules.includes(item.path) : !item.path.startsWith('node:') && item.path !== '@deepseek-ai/dsh-scope') throw Error('Unexpected import ' + item.path)
    }
  }
}
if (!check) {
  await mkdir('lib', { recursive:true })
  await mkdir('../../.cache/packages', { recursive:true })
  const code = 'window.__ModuleLoader__.load({ id: ' + JSON.stringify(name) +
    ', factory(require) { const module = {exports:{}}; const exports = module.exports;\n' +
    client.outputFiles[0].text + '\nreturn module.exports; } });\n'
  await writeFile('lib/client.js', code)
  await writeFile('lib/index.js', host.outputFiles[0].text)
}
console.log('Verified independent client and host module graphs for ' + name)
