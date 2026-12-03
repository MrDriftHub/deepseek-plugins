import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const packageDir = new URL('../', import.meta.url)
const require = createRequire(new URL('../../../package.json', import.meta.url))
const { build } = require('esbuild')
const { name, version } = JSON.parse(await readFile(new URL('package.json', packageDir), 'utf8'))
const sourceVersion = (await readFile(new URL('version', packageDir), 'utf8')).trim()
if (sourceVersion !== version) throw new Error(`${name}: version and package.json differ`)

const common = {
  absWorkingDir: fileURLToPath(packageDir),
  bundle: true,
  target: 'es2022',
  sourcemap: true,
  legalComments: 'eof',
}

const server = { ...common, platform: 'node', format: 'esm' }
await build({
  ...server,
  entryPoints: ['src/index.ts'],
  outfile: 'lib/index.js',
  external: ['@deepseek-ai/*', 'pg-native'],
  // pg is bundled as CommonJS and still needs Node's require for built-ins.
  banner: {
    js: "import { createRequire as __dsh_createRequire__ } from 'node:module';\nconst require = __dsh_createRequire__(import.meta.url);",
  },
})

await build({
  ...server,
  entryPoints: {
    'chart-layout': 'src/ui/client/chart-layout.ts',
    'chart-sanitize': 'src/chart-sanitize.ts',
    'chart-tokens': 'src/chart-tokens.ts',
    'chart-turn': 'src/ui/client/chart-turn.ts',
    chart: 'src/chart.ts',
    prompt: 'src/prompt.ts',
    'sql-hints': 'src/sql-hints.ts',
    theme: 'src/ui/client/theme.ts',
  },
  outdir: 'lib',
})

await build({
  ...common,
  entryPoints: ['src/ui/client/index.tsx'],
  outfile: 'lib/client.js',
  platform: 'browser',
  format: 'cjs',
  jsx: 'automatic',
  external: ['@deepseek-ai/*', 'react', 'react-dom'],
  define: { 'process.env.NODE_ENV': '"production"' },
  banner: {
    js: `window.__ModuleLoader__.load({ id: ${JSON.stringify(name)}, factory: (require) => {\nvar module = { exports: {} };`,
  },
  footer: { js: 'return module.exports; } });' },
})
