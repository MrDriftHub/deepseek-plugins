import { useId, useState } from 'react'
import type { Chunking } from './api'
import { FieldTitle } from './FieldTitle'
import { Select } from './Select'

const strategies = [
  { id: 'recursive', name: '递归切分' },
  { id: 'fixed', name: '固定长度' },
  { id: 'separator', name: '按分隔符' },
  { id: 'token', name: '按 Token' },
  { id: 'structure', name: '按文档结构' },
  { id: 'semantic', name: '语义分块' },
]
const hints: Record<Chunking['strategy'], string> = {
  recursive: '优先在段落、句子和标点处分块。',
  fixed: '按固定字符数切分，按指定长度重叠。',
  separator: '在指定分隔符处分块，超长部分继续按长度切分。',
  token: '按所选编码器计数，在完整字符边界切分。',
  structure: '保留 PDF 页、Markdown 和 Word 标题或 TXT 段落，超长部分继续切分。',
  semantic: '用向量模型比较相邻句子，话题变化或达到长度上限时分块。',
}
type ChunkProps = {
  config: Chunking
  change: (c: Partial<Chunking>) => void
  busy: boolean
}

export function ChunkStrategy({ config, change, busy }: ChunkProps) {
  return (
    <Select
      label="分块策略"
      description={hints[config.strategy]}
      options={strategies}
      value={config.strategy}
      disabled={busy}
      onChange={(value) => change({
        strategy: value as Chunking['strategy'],
        overlap: Math.max(0, Math.min(config.overlap ?? 100, config.size - 1)),
        separator: config.separator ?? '\\n',
        encoding: config.encoding ?? 'cl100k_base',
        threshold: config.threshold ?? 0.75,
      })}
    />
  )
}

function LengthInput({ label, unit, value, min, max, onChange }: {
  label: string
  unit: string
  value: number
  min: number
  max: number
  onChange: (value: number) => void
}) {
  const unitId = useId()
  const [draft, setDraft] = useState<string | null>(null)
  const text = draft ?? (Number.isFinite(value) ? String(value) : '')
  return (
    <span className="uir-unit">
      <input
        aria-label={label}
        aria-describedby={unitId}
        type="number"
        min={min}
        max={Number.isFinite(max) ? max : undefined}
        required
        value={text}
        onChange={(e) => {
          setDraft(e.currentTarget.value)
          onChange(e.currentTarget.valueAsNumber)
        }}
        onBlur={() => setDraft(null)}
      />
      <span className="uir-unit-suffix">
        <span aria-hidden="true">{text}</span>
        <span id={unitId}>{unit}</span>
      </span>
    </span>
  )
}

export function ChunkFields({ config, change, busy }: ChunkProps) {
  const { strategy, size, overlap = 100, separator = '\\n', encoding = 'cl100k_base', threshold = 0.75 } = config
  const unit = strategy === 'token' ? 'Token' : '字符'
  return (
    <div className="uir-chunk-fields">
      {strategy === 'separator' && (
        <label>
          <FieldTitle text="分隔符" hint="可输入文字或标点，换行用 \n，制表符用 \t。" />
          <input
            aria-label="分隔符"
            required
            maxLength={64}
            value={separator}
            onChange={(e) => change({ separator: e.target.value })}
          />
        </label>
      )}
      {strategy === 'token' && (
        <label>
          <span>编码器</span>
          <Select
            label="编码器"
            disabled={busy}
            value={encoding}
            options={['cl100k_base', 'o200k_base'].map((id) => ({ id, name: id }))}
            onChange={(value) => change({ encoding: value as Chunking['encoding'] })}
          />
        </label>
      )}
      <label>
        <FieldTitle text="最大分块长度" hint="每个片段的长度上限，取值 16 至 8192。" />
        <LengthInput label="最大分块长度" unit={unit} min={16} max={8192} value={size}
          onChange={(value) => change({ size: value })} />
      </label>
      {strategy !== 'structure' && strategy !== 'semantic' && (
        <label>
          <FieldTitle text="重叠长度" hint="相邻片段允许重复的最大长度，须小于分块长度。" />
          <LengthInput label="重叠长度" unit={unit} min={0} max={size - 1} value={overlap}
            onChange={(value) => change({ overlap: value })} />
        </label>
      )}
      {strategy === 'semantic' && (
        <label>
          <FieldTitle text="相似度阈值" hint="相邻句子的余弦相似度低于此值时开始新块。阈值越高，越容易切开。" />
          <input
            aria-label="相似度阈值"
            type="number"
            min={0}
            max={1}
            step="any"
            required
            value={Number.isFinite(threshold) ? threshold : ''}
            onChange={(e) => change({ threshold: e.target.valueAsNumber })}
          />
        </label>
      )}
    </div>
  )
}
