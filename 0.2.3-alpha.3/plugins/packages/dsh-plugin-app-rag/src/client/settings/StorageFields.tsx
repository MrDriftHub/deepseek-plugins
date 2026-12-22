import type { StorageConnection, StorageEngine } from '../transport/api'
import { FieldTitle } from '../components/FieldTitle'
import { Select } from '../components/Select'

export function StorageFields({
  connection, engines, busy, change, select, schema,
}: {
  connection: StorageConnection
  engines: Record<string, StorageEngine>
  busy: boolean
  change: (fields: Partial<StorageConnection>) => void
  select: (engine: string) => void
  schema?: string
}) {
  const { engine, address, hasSecret } = connection
  const useDefault = !address.trim()
  return (
    <>
      <label>
        <FieldTitle text="存储引擎" />
        <Select
          label="存储引擎"
          value={engine}
          disabled={busy}
          options={Object.entries(engines).map(([id, e]) => ({ id, name: e.label }))}
          onChange={select}
        />
      </label>
      <label>
        <FieldTitle text="连接地址" hint="留空使用部署环境的向量库连接。" />
        <input
          value={address}
          spellCheck={false}
          autoCapitalize="none"
          autoComplete="off"
          placeholder={engines[engine].addressExample}
          onChange={(e) => change({ address: e.target.value, hasSecret: false, key: '' })}
        />
      </label>
      {schema !== undefined && (
        <label>
          <FieldTitle
            text="数据库架构"
            hint="填写向量数据库中已有的 schema 名称。留空使用部署配置。"
          />
          <input
            value={connection.schema ?? ''}
            placeholder={schema}
            autoCapitalize="none"
            spellCheck={false}
            maxLength={63}
            onChange={(e) => change({ schema: e.target.value })}
          />
        </label>
      )}
      <label>
        <FieldTitle text="访问凭据" />
        <input
          type="password"
          autoComplete="new-password"
          disabled={useDefault}
          value={connection.key ?? ''}
          placeholder={useDefault ? '使用部署环境的凭据' : hasSecret ? '已配置，留空保留' : '数据库密码'}
          onChange={(e) => change({ key: e.target.value })}
        />
      </label>
    </>
  )
}
