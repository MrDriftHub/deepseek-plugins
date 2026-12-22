# 列表

以下 JSX 只演示信息结构与状态关系，实际组件、样式和事件按目标项目的技术栈实现。「不合格」是 AI 未遵循本规范时容易生成的代码，不代表某个现有产品。

## 单行数据表格

产品已有同类表格时，先对照表头与正文的字号、留白、分隔线、操作列和分页。固定表头用不透明底色，检查滚动后文字不会透出。行内按钮不应额外撑高单行。状态与操作分列时，空操作保留原列。分别检查长名称、无操作、行悬停和键盘焦点。所有表格的表头、分组行和数据行两端统一采用主题小圆角（--dsw-radius-sm，缺省 8px）。悬停、选中、键盘聚焦和固定表头保持同样的轮廓。表格使用分离边框和零间距，背景绘制在单元格上。首格只设置左侧两角，末格只设置右侧两角，中间列贴合。单列或跨列行须同时保留四角，表头的底色伪元素继承圆角。按钮和分页控件的圆角单独核对。多行单元格按内容自然增高。

## 列表项以卡片呈现

当一组同类对象以卡片呈现时，每张卡片应是完整、易扫读的信息单元：顶部放图标、名称或标识，以及开关或主要操作；中部放简短说明；底部放数量、时间等次要信息。顶部是开关时，底部右侧通常用“⋯”更多菜单收纳操作；顶部已经提供操作时，底部通常只保留次要信息，不重复设置操作。通过卡片的整体轮廓、留白、文字层级和必要分隔建立结构，同类卡片保持一致的信息顺序、内边距和对齐方式。内容过长时妥善处理，确保名称、状态和操作仍可识别；不要为填满卡片添加内容，也不要给普通列表卡片加无实际含义的单侧装饰边。此规则只适用于列表项式卡片，不套用到所有卡片。

**不合格：** 把普通列表项做成警告块，添加无意义的单侧强调边；重复说明名称，把开关和其他操作都堆在底部，用户扫一眼看不出当前状态。

```jsx
function ItemCard({ item }) {
  return (
    <div className="card" style={{ borderLeft: "4px solid orange" }}>
      <small>功能卡片</small>
      <h3>{item.name}</h3>
      <p>这是 {item.name}，可以在下方管理 {item.name}。</p>
      <button>确认并启用</button>
      <button>设置</button>
      <small>{item.fileCount} 个文件 · {item.updatedAt}</small>
    </div>
  );
}
```

**合格：** 顶部识别对象及开关状态，中部说明用途，底部集中次要信息与更多操作；普通卡片靠整体轮廓和留白建立结构。

```jsx
function ItemCard({ item, enabled, onToggle, onMore }) {
  return (
    <article className="list-card" aria-labelledby={`item-${item.id}`}>
      <header className="list-card__header">
        <span aria-hidden="true">{item.icon}</span>
        <h3 id={`item-${item.id}`}>{item.name}</h3>
        <input
          type="checkbox"
          checked={enabled}
          onChange={(event) => onToggle(event.target.checked)}
          aria-label={`启用 ${item.name}`}
        />
      </header>
      <p className="list-card__description">{item.description}</p>
      <footer className="list-card__footer">
        <span>{item.fileCount} 个文件 · {item.updatedAt}</span>
        <button type="button" onClick={onMore} aria-label={`${item.name} 的更多操作`}>
          ⋯
        </button>
      </footer>
    </article>
  );
}
```

**检查点：** 同类卡片的图标、名称、开关、说明和底部信息按相同顺序对齐；长说明截断后名称、状态和操作仍可辨认。若顶部已是主要操作，底部不再重复放操作。单个提示块不是列表项，不套用这份卡片结构。

## 列表操作与选项展示

根据用户当前要完成的任务、选项的使用频率，以及选错后对结果的影响，决定直接展示或按需展开。让用户先看到完成当前任务所需的内容，也能找到其余功能。

- **（1）决定功能的显示层级。** 列出当前界面的操作和选项，逐项判断：用户完成什么任务、多久会用到一次、选择错误会影响什么。当前任务必需、经常使用或必须确认的内容直接显示；较少使用且有可靠默认值的内容可以收起。
- **（2）整理列表工具区。** 把当前任务常用的操作放在工具区可见位置，其余操作收进可发现的菜单。不要把所有操作排成同等醒目的一大片，也不要只留下一个「更多」，让用户每次都先打开菜单寻找主要操作。
- **（3）说明列表操作的对象和范围。** 列表经过筛选或勾选后，相关操作应明确作用于当前结果、已选项目还是全部数据。涉及数量时，在范围选项和操作附近显示对应数量；筛选或选择变化后同步更新，避免用户误操作全量数据。
- **（4）先展示决定结果的表单选项。** 会改变输出形式、作用范围或最终结果，且用户通常需要当场确认的选项，应在提交前直接可见，并按决策顺序排列。不要因为表单较长，就把这些选择一并藏进折叠区。
- **（5）按需展开次要设置。** 较少调整、能够安全使用默认值的设置可放在相关选项附近的折叠区。只呈现与当前选择适用的设置；展开后在原表单内调整，收起时保留已填写的值。
- **（6）按实际频率调整位置。** 被称为「高级」的设置，如果目标用户在这项任务中经常修改，就应提升到直接可见区域。是否收起由任务和使用情况决定，不由设置名称或技术复杂度决定。
- **（7）让折叠入口说明内容。** 入口保持可见，并用具体名称指出其中是什么；必要时用极短的预览展示设置类别或当前值。避免只写含糊的「更多」，也避免靠长篇说明解释入口。
- **（8）提交前呈现结果摘要。** 在操作附近集中显示当前关键选择、作用范围及数量，让用户不用重新展开设置也能确认结果。按钮可见文案仍只写动作；数量和范围由相邻摘要表达。
- **（9）验证两类任务。** 检查常规用户能否不展开次要设置就完成任务；需要调整次要设置的用户能否发现入口、展开并完成修改。同时检查展开状态、当前值、键盘焦点和可访问名称是否清楚，收放后不丢失已填内容。

**不合格：** 只留下含糊的「更多」，把常用导出和决定结果的范围、格式都藏起来；没有显示已选数量，提交按钮又暗示导出全部。

```jsx
function Records({ rows }) {
  return (
    <>
      <div className="toolbar"><button>更多</button></div>
      <details>
        <summary>高级设置</summary>
        <select><option>已选项目</option><option>全部记录</option></select>
        <select><option>CSV</option><option>PDF</option></select>
      </details>
      <button>确认并导出全部记录</button>
    </>
  );
}
```

**合格：** 工具区直接显示常用入口和当前选择数量；进入导出操作后，范围与格式在提交前可见，只有可安全使用默认值的文件名设置按需展开。

```jsx
import { useState } from "react";

function Records({ filteredRows, selectedIds, onExport }) {
  const [exportOpen, setExportOpen] = useState(false);
  const [scope, setScope] = useState("selected");
  const [format, setFormat] = useState("csv");
  const count = scope === "selected" ? selectedIds.length : filteredRows.length;

  return (
    <>
      <div className="toolbar">
        <label>筛选 <input type="search" /></label>
        <output aria-live="polite">已选 {selectedIds.length} 项</output>
        <button type="button" onClick={() => setExportOpen(true)}>导出</button>
        <button type="button" aria-label="其他操作">⋯</button>
      </div>
      {exportOpen && (
        <form onSubmit={(event) => {
          event.preventDefault();
          onExport({ scope, format });
        }}>
          <fieldset>
            <legend>导出范围</legend>
            <label>
              <input type="radio" name="scope" checked={scope === "selected"}
                onChange={() => setScope("selected")} />
              已选 {selectedIds.length} 项
            </label>
            <label>
              <input type="radio" name="scope" checked={scope === "filtered"}
                onChange={() => setScope("filtered")} />
              筛选结果 {filteredRows.length} 项
            </label>
          </fieldset>
          <label>
            格式
            <select value={format} onChange={(event) => setFormat(event.target.value)}>
              <option value="csv">CSV</option>
              <option value="pdf">PDF</option>
            </select>
          </label>
          <details>
            <summary>文件名</summary>
            <label>文件名 <input defaultValue="records" /></label>
          </details>
          <p>{count} 项 · {format.toUpperCase()}</p>
          <button type="submit" disabled={count === 0}>导出</button>
        </form>
      )}
    </>
  );
}
```

**检查点：** 筛选或勾选变化后，工具区数量、范围选项和提交前摘要同步更新；收起再展开次要设置不丢失已填内容。决定结果的格式或范围不能仅因表单较长而藏进「高级设置」。
