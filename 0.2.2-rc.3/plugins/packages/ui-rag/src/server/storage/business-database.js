import { credentialKey } from '@deepseek-ai/dsh-credentials'
import { z } from 'zod'
import { RagError, choice, requireValue } from '../validation.js'
import { postgres } from './postgres-database.js'

export const databaseStores = { postgres }

// Older releases wrote a marker when no separate connection was configured.
// Accept it only on disk. It is neither an engine nor a valid settings request.
export const databaseSchema = z.preprocess(
  value => value?.engine === 'host' && !value.address && !value.secret && !value.id ? undefined : value,
  z.discriminatedUnion('engine', Object.values(databaseStores).map(store => store.config)).optional(),
)

function adapter(engine) {
  return databaseStores[choice(engine, Object.keys(databaseStores), '存储引擎')]
}

export function databaseDraft(input) {
  return adapter(input.engine).draft(input)
}

export function databaseView(saved, deployed) {
  const databaseEngines = Object.fromEntries(
    Object.entries(databaseStores).map(([id, { label, defaults, addressExample }]) =>
      [id, { label, defaults, addressExample }]),
  )
  const [engine] = Object.keys(databaseEngines)
  const database = saved
    ? { ...databaseDraft(saved), hasSecret: !!saved.secret }
    : deployed ?? { engine, address: '', ...databaseEngines[engine].defaults, hasSecret: false }
  const { secret, ...visible } = database
  return { database: visible, databaseEngines }
}

export async function verifyDeployedDatabase(repo, input) {
  const current = repo.deployedDatabase
  if (!current || input?.engine !== current.engine || input.key) return false
  const store = adapter(current.engine)
  if (!store.sameDestination(current, input) || current.ssl !== input.ssl) return false
  await store.verify(repo.chunks)
  return true
}

const occupied = table => !table.entries()[Symbol.iterator]().next().done
const hasData = store => occupied(store.libraries) || occupied(store.docs)

export async function attachBusinessDatabase(repo, credentials, library, doc, WriteQueue) {
  const { close, settings } = repo
  let active
  async function stage(config, password, test = false, restore = false) {
    const { database: previous, namespace } = settings.get()
    const store = adapter(config.engine)
    const same = previous?.engine === config.engine && store.sameDestination(previous, config)
    if (!test && !restore && !same)
      requireValue(!hasData(repo) && !occupied(repo.imports) && !occupied(repo.vectors), 409,
        '已有知识库或待处理任务，请先迁移业务数据，不能直接切换存储')
    if (same) config.id = previous.id
    const staged = await store.stage(config, password, {
      namespace, library, doc, WriteQueue, test, restore, active: same ? active?.target : undefined,
    })
    // Tests are rolled back by the driver. A credential rotation only swaps its connection pool.
    if (test || !staged.target) return staged
    if (!restore && hasData(staged.target)) {
      await staged.discard()
      throw new RagError(409, '目标已有知识库数据，请核对连接')
    }
    return {
      discard: staged.discard,
      async commit() {
        const previous = active
        active = staged
        Object.assign(repo, staged.target)
        await previous?.discard()
      },
    }
  }
  const config = settings.get().database
  if (config) {
    requireValue(!hasData(repo), 409, '检测到多个业务库存在数据，请核对数据来源')
    const record = await credentials.readRecord(credentialKey('ui-rag', config.secret))
    requireValue(record?.kind === 'api-key' && record.key, 503, '业务数据库凭据不可用')
    const restored = await stage(databaseDraft(config), record.key, false, true)
    await restored.commit()
  } else {
    for (const store of Object.values(databaseStores)) {
      repo.deployedDatabase = await store.deployed?.(repo.chunks)
      if (repo.deployedDatabase) break
    }
  }
  repo.stageDatabase = stage
  repo.close = async () => {
    try { await active?.discard() } finally { await close() }
  }
}
