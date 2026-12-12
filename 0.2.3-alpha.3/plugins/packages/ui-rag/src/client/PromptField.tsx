import { useId } from 'react'

// The example stays local until the administrator explicitly fills and saves it.
const example = '用户询问内部制度、操作流程或业务规范时，先用 rag_search 检索相关资料。片段不足时，用 rag_read 核对原文。回答时标明文件来源，找不到依据时说明缺少哪些信息。'

export function PromptField({ value, change }: { value: string; change(text: string): void }) {
  const id = useId()
  return (
    <label className="uir-prompt">
      <span>知识库使用指引</span>
      <textarea
        aria-label="知识库使用指引"
        aria-describedby={id}
        value={value}
        placeholder={example}
        maxLength={4000}
        rows={10}
        onChange={event => change(event.currentTarget.value)}
        onKeyDown={event => {
          if (event.key !== 'Tab' || value || event.shiftKey || event.altKey || event.ctrlKey || event.metaKey ||
              event.repeat || event.nativeEvent.isComposing) return
          event.preventDefault()
          event.stopPropagation()
          const input = event.currentTarget
          change(example)
          requestAnimationFrame(() => input.setSelectionRange(example.length, example.length))
        }}
      />
      <small id={id}>
        <span>对所有启用知识库的账号生效，留空不注入。</span>
        {value ? <span>{value.length} / 4000</span> : <span><kbd>Tab</kbd> 填入示例</span>}
      </small>
    </label>
  )
}
