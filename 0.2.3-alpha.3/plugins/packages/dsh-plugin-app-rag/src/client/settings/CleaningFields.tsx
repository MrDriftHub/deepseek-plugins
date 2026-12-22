import { useRef } from 'react'
import type { Cleaning } from '../transport/api'
import { FieldTitle } from '../components/FieldTitle'

const options = [
  ['spaces', '合并多余空格', '合并行内连续空格，保留行首缩进和制表符。'],
  ['blankLines', '合并连续空行', '段落之间最多保留一个空行。'],
  ['invalidCharacters', '移除乱码和异常控制符', '移除 �、零宽空格和异常控制符，保留正常的中英文与表情。'],
  ['links', '清理链接', '移除正文中的网址和超链接地址，保留显示文字和图片说明。无论链接能否访问都会清理。'],
  ['paths', '清理路径', '移除 Windows、macOS、Linux 文件路径、共享路径和 file 地址，包括相对路径。无论文件是否存在都会清理。'],
] as const

type Props = {
  config: Cleaning
  change: (patch: Partial<Cleaning>) => void
  sample: string
  setSample: (text: string) => void
  preview?: string
  onPreview: () => void
}

export function CleaningFields({ config, change, sample, setSample, preview, onPreview }: Props) {
  const list = useRef<HTMLDivElement>(null)
  const { rules } = config
  function focusRule(index: number) {
    // Keep the settings panel and preview in place when moving between rules.
    requestAnimationFrame(() => {
      const container = list.current
      const row = container?.children[index]
      if (!container || !row) return
      container.scrollTop += row.getBoundingClientRect().top - container.getBoundingClientRect().top
      row.querySelector('input')?.focus({ preventScroll: true })
    })
  }
  function update(index: number, patch: Partial<Cleaning['rules'][number]>) {
    change({ rules: rules.map((rule, i) => i === index ? { ...rule, ...patch } : rule) })
  }
  function move(index: number, target: number) {
    const ordered = rules.slice()
    ordered.splice(target, 0, ...ordered.splice(index, 1))
    change({ rules: ordered })
    focusRule(target)
  }
  function add() {
    change({ rules: [...rules, { pattern: '', flags: 'gm', replacement: '' }] })
    focusRule(rules.length)
  }
  function remove(index: number) {
    const next = rules.filter((_, i) => i !== index)
    change({ rules: next })
    if (next.length) focusRule(Math.min(index, next.length - 1))
  }
  return (
    <div className="uir-cleaning">
      <div className="uir-clean-title">
        <strong>标准清洗</strong>
        <span>对所有用户新导入和重新分块的文档生效</span>
      </div>
      {options.map(([key, label, hint]) => (
        <div className="uir-clean-option" key={key}>
          <FieldTitle text={label} hint={hint} />
          <button type="button" className="uir-switch" aria-label={label} role="switch"
            aria-checked={config[key]} onClick={() => change({ [key]: !config[key] })}>
            <i />
          </button>
        </div>
      ))}
      <div className="uir-clean-title">
        <FieldTitle text="正则规则" hint="标准清洗后按顺序执行，最多 12 条。使用 JavaScript 正则语法，表达式不含两侧斜杠。" />
        <button type="button" disabled={rules.length >= 12} onClick={add}>添加</button>
      </div>
      <div ref={list} className="uir-clean-rules" role="region" aria-label="正则规则">
        {!rules.length && <span className="uir-clean-empty">暂无正则规则</span>}
        {rules.map(({ pattern, flags, replacement }, i) => (
          <div key={i} className="uir-clean-rule" role="group" aria-label={'规则 ' + (i + 1)}>
            <div className="uir-clean-title">
              <span>规则 {i + 1}</span>
              {rules.length > 1 && <>
                <button type="button" disabled={!i} onClick={() => move(i, i - 1)}>上移</button>
                <button type="button" disabled={i === rules.length - 1} onClick={() => move(i, i + 1)}>下移</button>
              </>}
              <button type="button" onClick={() => remove(i)}>删除</button>
            </div>
            <div className="uir-clean-inputs">
              <label>正则表达式
                <input required maxLength={256} spellCheck={false} value={pattern}
                  placeholder="^第\s*\d+\s*页$" onChange={e => update(i, { pattern: e.target.value })} />
              </label>
              <label>
                <FieldTitle text="标志" hint="g 全局，i 忽略大小写，m 多行，s 允许点号匹配换行。默认启用 Unicode（u）。" />
                <input maxLength={5} value={flags} spellCheck={false} onChange={e => update(i, { flags: e.target.value })} />
              </label>
              <label>替换为
                <input maxLength={128} value={replacement} spellCheck={false} placeholder="留空删除，支持 $1"
                  onChange={e => update(i, { replacement: e.target.value })} />
              </label>
            </div>
          </div>
        ))}
      </div>
      <div className="uir-clean-title">
        <FieldTitle text="清洗预览" hint="按纯文本预览当前规则。样本仅用于本次预览，不会保存到知识库或设置。" />
        <button type="button" disabled={!sample} onClick={onPreview}>预览</button>
      </div>
      <div className="uir-clean-sample">
        <label>清洗前原文
          <textarea maxLength={4000} value={sample} spellCheck={false} placeholder="粘贴待清洗的原文"
            onChange={e => setSample(e.target.value)} />
        </label>
        <label>清洗后原文
          <textarea readOnly value={preview ?? ''} placeholder={preview === undefined ? '点击预览查看清洗结果' : '清洗后没有正文'} />
        </label>
      </div>
    </div>
  )
}
