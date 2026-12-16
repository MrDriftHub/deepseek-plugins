import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { posix } from 'node:path'
import { parseEntryYaml } from '@deepseek-ai/cordis-plugin-include'
import ts from 'typescript'
import { root, workspacePackages } from './workspace-layout.mjs'
import { resolvePackageArchive } from './package-archive.mjs'

// Parse executable imports so bundled JSDoc examples are not treated as files.
function runtimeImports(source, filename) {
  const imports=[]
  const visit=node=>{
    if ((ts.isImportDeclaration(node)||ts.isExportDeclaration(node))
      &&node.moduleSpecifier&&ts.isStringLiteralLike(node.moduleSpecifier)) imports.push(node.moduleSpecifier.text)
    if (ts.isCallExpression(node)) {
      const callee=node.expression
      const loadsModule=callee.kind===ts.SyntaxKind.ImportKeyword
        ||(ts.isIdentifier(callee)&&callee.text==='require')
        ||(ts.isPropertyAccessExpression(callee)&&ts.isIdentifier(callee.expression)
          &&callee.expression.text==='require'&&callee.name.text==='async')
      if (loadsModule&&node.arguments[0]&&ts.isStringLiteralLike(node.arguments[0])) imports.push(node.arguments[0].text)
    }
    ts.forEachChild(node,visit)
  }
  visit(ts.createSourceFile(filename,source,ts.ScriptTarget.Latest,true,ts.ScriptKind.JS))
  return imports
}

function isWorkspacePlugin(name) {
  return /^(?:dsh-plugin-|dsh-workspace-|@dsh-workspace\/)/u.test(name)
}

const selected = new Set(process.argv.slice(2))
const built = selected.has('--built')
selected.delete('--built')
for (const directory of selected) assert.match(directory,/^[a-z0-9][a-z0-9_-]*$/,'Expected a plugin directory name.')
const checked = new Set()
let count = 0
for await (const entry of workspacePackages(selected)) {
  const manifest=JSON.parse(await readFile(new URL(entry.path + 'package.json',root),'utf8'))
  if (typeof manifest.scripts?.pack !== 'string') continue
  const filename=manifest.name.replace(/^@/,'').replaceAll('/','-')+'-'+manifest.version+'.tgz'
  const archive = await resolvePackageArchive(filename, built)
  const tar = fileURLToPath(archive)
  const files=new Set(execFileSync('tar',['-tzf',tar],{encoding:'utf8'}).trim().split(/\r?\n/))
  const read=path=>execFileSync('tar',['-xOf',tar,path],{encoding:'utf8',maxBuffer:128*1024*1024})
  const packed=JSON.parse(read('package/package.json'))
  assert.equal(packed.name,manifest.name)
  assert.equal(packed.version,manifest.version)
  assert.equal(packed.engines.dsh,manifest.engines.dsh)
  assert.equal(read('package/version').trim(),manifest.version)
  // pnpm can omit prepack from the published manifest.
  const commands = scripts => Object.fromEntries(Object.entries(scripts ?? {}).filter(([key]) => key !== 'prepack'))
  assert.deepEqual(commands(packed.scripts),commands(manifest.scripts),entry.name + ': stale package scripts')
  assert.deepEqual(packed.exports,manifest.exports,entry.name + ': stale package exports')
  assert.equal(read('package/README.md'),await readFile(new URL(entry.path + 'README.md',root),'utf8'),entry.name + ': stale README')
  assert.match(packed.name, /^dsh-plugin-[a-z0-9_-]+$/u)
  for (const dependencyType of ['dependencies', 'optionalDependencies', 'peerDependencies', 'devDependencies']) {
    for (const [name, version] of Object.entries(packed[dependencyType] ?? {})) {
      const alias = version.startsWith('npm:') ? version.slice(4) : ''
      assert.ok(!isWorkspacePlugin(name) && !isWorkspacePlugin(alias), `${entry.name}: ${dependencyType} depends on another plugin: ${name}`)
      assert.ok(!/^(?:file|link|workspace):/u.test(version), `${entry.name}: ${dependencyType} uses a local dependency: ${name}`)
    }
  }
  const bundlePatch = manifest.dsh?.bundle ? (packed.dsh?.bundle?.patch ?? './cordis.patch.yml').replace(/^\.\//, '') : undefined
  const required = ['README.md','LICENSE', ...(bundlePatch ? [bundlePatch,'icon.svg','locale/en.json','locale/zh.json'] : [])]
  for (const resource of required) assert.ok(files.has('package/'+resource),`${entry.name}: missing ${resource}`)
  if (bundlePatch) {
    let patches
    try {
      patches = parseEntryYaml(read(`package/${bundlePatch}`))
    } catch (cause) {
      throw new Error(`${entry.name}: invalid Cordis bundle patch ${bundlePatch}`, { cause })
    }
    assert.ok(Array.isArray(patches) && patches.every(patch => patch && typeof patch === 'object' && !Array.isArray(patch)),
      `${entry.name}: ${bundlePatch} must be a YAML sequence of patch mappings`)
  }
  for (const value of Object.values(packed.exports)) {
    for (const target of typeof value === 'string' ? [value] : Object.values(value)) {
      if (target.includes('*')) continue
      assert.ok(files.has('package/'+target.replace(/^\.\//,'')),`${entry.name}: missing export ${target}`)
    }
  }
  if (packed.dsh?.client) {
    assert.equal(packed.dsh.client.platform,'web')
    const target=packed.exports['./client']
    assert.equal(typeof target,'string',`${entry.name}: missing browser entry export`)
    const client=read('package/'+target.replace(/^\.\//,''))
    assert.ok(client.includes('window.__ModuleLoader__.load('),`${entry.name}: invalid browser entry`)
    assert.ok(client.includes(packed.name),`${entry.name}: missing browser bundle identity`)
  }
  if (entry.name.startsWith('fs-')) {
    for (const locale of ['en','zh']) assert.ok(files.has(`package/locale/attachments/${locale}.json`),`${entry.name}: missing attachment locale ${locale}`)
    for (const module of ['attachments','materialized','lazy']) {
      const flat = `package/lib/shared/file-storage/${module}.js`
      const scoped = `package/lib/${entry.name}/shared/file-storage/${module}.js`
      assert.ok(files.has(flat) || files.has(scoped), `${entry.name}: missing ${module} runtime`)
    }
  }
  for (const file of files) {
    assert.ok(!/(?:^|\/)(?:node_modules|\.env|\.cache|connections\.json)(?:\/|$)/.test(file),`Unwanted secret/dependency artifact: ${file}`)
    assert.ok(!/(?:^|\/)(?:tests?|fixtures|__tests__|__fixtures__)(?:\/|$)|\.(?:test|spec)\.|(?:^|\/)ACCEPTANCE\.md$/u.test(file),`Unwanted test artifact: ${file}`)
    if (!file.endsWith('.js')) continue
    const directory = posix.dirname(file)
    for (const specifier of runtimeImports(read(file),file)) {
      if (isWorkspacePlugin(specifier)) {
        const self = specifier === packed.name || specifier.startsWith(`${packed.name}/`)
        assert.ok(self, `${entry.name}: ${file} imports another plugin: ${specifier}`)
      }
      if (specifier.startsWith('#runtime-file-storage/')) {
        const pattern = packed.imports?.['#runtime-file-storage/*']
        assert.equal(typeof pattern, 'string', `${entry.name}: missing import map for ${specifier}`)
        const target = 'package/' + pattern.replace(/^\.\//, '').replace('*', specifier.slice('#runtime-file-storage/'.length))
        assert.ok(files.has(target), `${entry.name}: ${file} imports missing ${target}`)
        continue
      }
      if (!specifier.startsWith('.')) continue
      const target=posix.normalize(posix.join(directory,specifier))
      assert.ok(files.has(target),`${entry.name}: ${file} imports missing ${target}`)
    }
  }
  console.log(JSON.stringify({plugin:packed.name,version:manifest.version,files:files.size,packedResources:true,relativeRuntimeImports:true,independentDependencies:true}))
  checked.add(entry.name)
  count++
}
assert.ok(count>0,'No workspace packages were found to verify.')
for (const directory of selected) assert.ok(checked.has(directory),`Workspace package not found: ${directory}`)
