import type { Chunking } from './api'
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
export function ChunkFields({
  config,
  change,
  busy,
}: {
  config: Chunking
  change: (c: Partial<Chunking>) => void
  busy: boolean
}) {
  const {
    strategy,
    size,
    overlap = 100,
    separator = '\\n',
    encoding = 'cl100k_base',
    threshold = 0.75,
  } = config
  const unit = strategy === 'token' ? 'Token' : '字符'
  return (
    <div className="uir-chunk-fields">
      <label>
        <span>
          分块策略{' '}
          <abbr title={hints[strategy]} aria-label={hints[strategy]} tabIndex={0}>
            ?
          </abbr>
        </span>
        <Select
          label="分块策略"
          options={strategies}
          value={strategy}
          disabled={busy}
          onChange={(value) =>
            change({
              strategy: value as Chunking['strategy'],
              overlap: Math.min(overlap, size - 1),
              separator,
              encoding,
              threshold,
            })
          }
        />
      </label>
      {strategy === 'separator' && (
        <label>
          <span>
            分隔符{' '}
            <abbr title="可输入文字或标点，换行用 \\n，制表符用 \\t。" tabIndex={0}>
              ?
            </abbr>
          </span>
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
        <span>
          最大分块长度{' '}
          <abbr title="每个片段的长度上限，取值 16 至 8192。" tabIndex={0}>
            ?
          </abbr>
        </span>
        <span className="uir-unit">
          <input
            aria-label="最大分块长度"
            type="number"
            required
            min={16}
            max={8192}
            value={size || ''}
            onChange={(e) => change({ size: Number(e.target.value) })}
          />
          {unit}
        </span>
      </label>
      {strategy !== 'structure' && strategy !== 'semantic' && (
        <label>
          <span>
            重叠长度{' '}
            <abbr title="相邻片段允许重复的最大长度，须小于分块长度。" tabIndex={0}>
              ?
            </abbr>
          </span>
          <span className="uir-unit">
            <input
              aria-label="重叠长度"
              type="number"
              required
              min={0}
              max={size - 1}
              value={overlap}
              onChange={(e) => change({ overlap: Number(e.target.value) })}
            />
            {unit}
          </span>
        </label>
      )}
      {strategy === 'semantic' && (
        <label>
          <span>
            相似度阈值{' '}
            <abbr title="相邻句子的余弦相似度低于此值时开始新块。阈值越高，越容易切开。" tabIndex={0}>
              ?
            </abbr>
          </span>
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
