# 提示词优化（Prompt Enhancer）

对话输入框的星标按钮称为「提示词」。草稿为空且无附件时，点击星标生成一条问题并填入草稿。已有文字时，点击星标或在输入框按 `Tab` 可以改写草稿。

鼠标停在空输入框上时，插件可以生成按输入框宽度换行的淡色建议。移开鼠标后建议仍然可见。焦点在输入框时按 `Tab`，或点击星标，可以采用已有建议。内容写入草稿后由用户编辑和发送。模型调用独立于会话日志。

## 交互细节

### 悬停生成

| 条件 | 行为 |
| --- | --- |
| 指针进入输入框、草稿为空、没有附件 | 开始计时，默认 2500ms |
| 计时结束且草稿仍为空 | 调 `POST /suggest`，带上最近几轮对话 |
| 输入新草稿、添加附件或切换会话 | 取消当前建议并清除预览 |
| 模型判断没有可承接的上下文（返回 `NONE`） | 不写入任何内容 |
| 生成完成且草稿仍为空、无附件 | 显示淡色预览，按 `Tab` 写入输入框 |
| 生成失败或超过配置的请求时限 | 在页面底部提示原因 |
| 指针离开输入框 | 取消未完成的悬停计时，保留已经发起的请求和已经显示的预览 |
| 会话一条历史都没有 | 直接返回空，不调用模型 |

### Tab 优化

有淡色建议时，输入框内的 `Tab` 采用建议。有文字时，`Tab` 在开启 `enhanceOnTab`、没有修饰键、输入法组词、`/` 或 `@` 补全及进行中的请求时改写草稿。

被接管时 `preventDefault()` + `stopPropagation()`，所以不会再触发宿主的焦点切换或补全提交。其余情况下 `Tab` 完全交还宿主。

改写结果回来时：如果草稿在请求期间被改过，结果丢弃并在页面底部提示「草稿已修改，优化结果未覆盖」；否则整体替换草稿。成功替换不弹提示——输入框内容已经变了，按钮和工具行保持原样。失败、被拒绝、被丢弃时才用页面底部的一条轻提示说明原因。

## 工作方式

插件安装在原版 DSH 的中央 Web Profile，通过官方 `conversation.input.right` 插槽扩展输入框。浏览器读取当前会话公开的模型选择和少量文本，经同源的 `/plugins/prompt-enhancer/enhance` 或 `/plugins/prompt-enhancer/suggest` 交给中央服务。服务使用原版 Connection 验证当前会话，在官方 `ctx.llm` 的模型目录中核对路由后执行请求。

中央请求只处理提交的草稿、模型选择和文本上下文。浏览器用会话 ID 在本地读取已加载的官方会话数据，发出的请求只包含具体的模型选择和文本。企业账号用于确认登录和权限，设置路由只允许管理员操作。单用户 Profile 使用原版 Connection 的已认证 owner 身份。

模型选择优先级依次为插件配置的 `provider` + `model`、当前会话下一次调用的模型、全局默认模型。每一项都要匹配中央官方模型目录。

使用原版 DSH 的安装入口加载归档，并由 Profile 的 bundle 清单启用。手写配置时，插件条目为 `id: utils_prompt-enhancer`、`name: dsh-plugin-utils_prompt-enhancer`。启用官方 Profile HMR 后，可以在线启用、停用和修改配置。

## 配置

入口在**设置对话框**左侧导航的「提示词优化」（`settings.section` 插槽，排在模型等分区之后）。DSH 的插件配置归设置域管理；插件页只负责启用/禁用和版本。

设置读取和保存均通过同一中央接口，Host 按 `utils_prompt-enhancer` 条目读取和保存配置。所有字段都是 `.volatile()`，保存后下一次请求（悬停生成或 Tab 优化）就使用新值。

两个提示词输入框留空时，会用内置指令作为**淡化的占位文本**显示，让你看得见默认内容；占位不是真实值，不改动就不会写进配置。在空输入框里按 `Tab` 会把这段占位指令直接写成可编辑的真实内容，方便基于它修改。

模型下拉框订阅官方 Host 模型目录的快照。它与会话输入框共用 `remote.session.modelCatalog()` 数据源，打开全局设置时无需先选会话。下拉框只显示模型名，默认跟随当前会话模型。推理等级来自所选模型的目录条目，留空表示使用该模型的默认档位。

### 多模态上下文

- 浏览器只传送当前会话中最近的用户和助手文本。
- 当前草稿附带的图片/文件只传**数量**（JSON 里的 `attachments`），内置指令会告诉模型"作者已经附了图/文件，用『附带的图片』指代，不要臆测内容"。
- 真正的像素不会重发：改写请求只做文本转换，附件本身仍由 Host 的附件管线管理，这也和 DSH 自己的请求投影一致（图片在超限时会以占位文本代替字节）。

| 配置 | 默认 | 说明 |
| --- | --- | --- |
| `provider` / `model` | 空 | 留空跟随当前会话模型；都填则用指定的辅助模型（例如更快的小模型）。只填一个会被忽略并回退到会话模型。 |
| `systemPrompt` | 空 | 留空使用内置改写指令；填入后**完全替换**它。 |
| `suggestPrompt` | 空 | 留空使用内置悬停指令（其中会写入 `maxSuggestChars` 上限）；填入后完全替换。 |
| `includeHistory` | `true` | 是否把最近几轮对话作为上下文。 |
| `historyMessages` | `12` | 最多带 12 条用户和助手消息，不是 12 轮对话。 |
| `historyMessageChars` | `1600` | 长消息截取开头，最多 1600 字符。 |
| `maxInputChars` | `12000` | 草稿长度上限。 |
| `maxOutputTokens` | `2048` | 单次调用输出上限。 |
| `temperature` | `0.2` | 降低改写和生成的随机性。 |
| `timeoutMs` | `60000` | 整次调用超时。 |
| `maxSuggestChars` | `200` | 建议问题字符上限，同时写进内置生成指令。 |
| `hoverSuggest` | `true` | 控制是否自动悬停生成。点击星标可以手动生成。 |
| `hoverDelayMs` | `2500` | 悬停计时，范围 500–30000ms。 |
| `enhanceOnTab` | `true` | 关掉后 Tab 归还宿主，只保留按钮。 |

## 安全与边界

- 路由只接受同源请求（`Origin` 与 `Host` 一致、`Sec-Fetch-Site` 为 `same-origin`/`none`、写请求必须是 JSON），避免任意网页消耗模型额度。
- 草稿与历史都以 JSON 结构传给模型，系统提示明确它们是数据而非指令。
- 改写结果为空、被 `max-tokens` 截断、或超过原文约 4 倍时拒绝回填；建议问题为空、为 `NONE`、或超长时同样拒绝。
- 插件卸载/禁用时 `ctx.effect` 会中止进行中的请求并移除样式。

## 已知限制

- **Tab 会让位**：打开 `/` 命令或 `@` 引用补全时，`Tab` 仍归宿主用于提交选中项；插件用「草稿以 `/` 开头或末尾有 `@token`」判断，复杂的多段混合输入可能误判，此时用星标按钮。
- **依赖宿主锚点**：输入框命中区域与焦点判断依赖宿主的 `[data-composer-card]` 标记。宿主改掉这个标记时，悬停与 Tab 会安静地不工作，按钮仍可用。
- 悬停生成会消耗模型额度。默认延迟 2.5 秒，且只在草稿无文字和附件时触发。关闭 `hoverSuggest` 可停用自动生成。

## 开发与打包

```sh
node scripts/build.mjs          # tsc 编译 Host + 打包浏览器端到 lib/client.js
node scripts/build.mjs --check  # 只做两侧类型检查
node scripts/build.mjs --test   # 类型检查 + 浏览器组件测试 + Host 单元测试
```

产物：`lib/index.js`（Host）与 `lib/client.js`（浏览器工厂）。安装包：

```sh
pnpm --dir plugins --filter dsh-plugin-utils_prompt-enhancer run pack
pnpm --dir plugins run check:packages --built utils_prompt-enhancer
```

## 目录

```text
src/index.ts                  Host 入口：配置和官方路由注册
src/routes.ts                 /plugins/prompt-enhancer 的配置、改写、建议和设置接口
src/central.ts                中央认证、设置与模型调用
src/enhance.ts                流式调用、finish 处理、改写与建议的输出校验
src/prompt.ts                 内置提示词、历史提取、JSON 包装、输出归一化
src/http-guard.ts             同源 / JSON 校验
src/draft.ts                  草稿比较与 `/`、`@` 触发判断
src/client/index.ts           注册 conversation.input.right 座位
src/client/EnhancerButton.tsx 星标按钮、悬停计时、Tab 接管、状态提示
src/client/api.ts             前端唯一传输通道
src/client/locales.ts         中英文案
src/client/styles.ts          内联样式表
tests/                        Host 单元测试（node:test）与浏览器组件测试（vitest + jsdom）
```
