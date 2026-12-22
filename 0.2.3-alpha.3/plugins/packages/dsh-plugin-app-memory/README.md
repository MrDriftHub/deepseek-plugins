# 记忆管理

`dsh-plugin-app-memory` 为 DSH 0.2.3-alpha.3 提供上下文压缩和当前线程的历史消息搜索。压缩后，摘要作为检查点继续参与当前对话。工具只在智能体调用时读取历史，不自动学习、检索或注入其他内容。

## 历史消息工具

- `memory_search` 接受关键词 `query`、返回数量 `limit`（1 至 6）以及可选的毫秒时间范围 `after`、`before`。查询已提交的用户和助手文本，按关键词匹配程度和时间排序，返回角色、时间、原文片段及短期引用。
- `memory_read` 接受搜索返回的 `ref` 和可选的 `adjacent`（0 至 3）。仅可读取命中的消息和指定范围内的相邻事件中的对话原文。引用绑定账号、当前会话和工作区，5 分钟失效。原消息被删除或发生变化后需重新搜索。
- 两个工具都从运行中的会话确定范围。授权在异步读取前后核验。继承消息、摘要检查点、工具输出、思考及识别到的敏感文本不参与检索。历史消息不能授权新的操作。
- 单次工具输出最多使用 2,048 Token 和窗口的 5%，同时受当前剩余预算限制。返回 `coverage=budget` 表示本次受预算限制。原文无法完整放入时不返回该条。

## 记忆管理 → 上下文压缩

**上下文压缩**先选模型，再调整参数。上下文窗口和最大输出来自宿主 LLM 服务，需要修改时请到左侧栏「模型」。按供应商和模型 ID 区分策略，切换模型保留当前页面的草稿。「保存」提交当前模型和全站摘要提示词，「重置」将草稿恢复到默认值，保存后生效。关闭自动压缩仍可手动执行 `/compact`。

| 参数 | 生效方式 |
| --- | --- |
| 触发比例 | 默认 80%。触发点取窗口乘以触发比例与窗口扣除输出、额外预留后余额的较小值，向下取整。 |
| 额外预留 | 自动取窗口的 1/16，最多 65,536 Token，同时限制在扣除输出后预算的一半以内，至少 1 Token。手动设为 0 时须显式填写摘要输出上限。 |
| 保留近期原文 | 默认按扣除输出后的窗口保留 16%，也可指定固定 Token 数。保留量应低于触发点。实际保留范围会避开不完整的工具调用。 |
| 摘要模型 | 默认沿用最近成功回复的模型。切换到其他供应商会将待压缩的历史发送给该供应商。 |
| 摘要输出上限 | 留空时取额外预留和摘要模型声明的最大输出中较小的值。 |
| 压缩重试次数、溢出重试次数 | 默认均为 1，设为 0 时不进行对应的额外重试。 |

页面按模型默认输出预算估算。实际请求显式指定输出上限时，引擎按请求预算计算。

**摘要提示词**全站共享一份摘要提示词。空输入框显示官方原文，按 Tab 填入后可编辑。保存后从下一次摘要请求起生效。清空并保存即可恢复官方原文。自定义内容替换摘要请求末尾的指令，原会话系统提示、检查点标记和已有摘要保持不变。

设置接口同时核验 `memory.center` 和 `memory.center.settings`。有账号服务时，全站设置额外核验管理员身份。独立 Web 仅允许经官方认证的本机所有者。设置通过 `memory.storage` 校验版本并原子保存。若其他人已更新设置，旧草稿不会覆盖新版本。

## 安全审计

通过可选的 `monitoring.events` 服务上报操作、操作者、目标、尝试次数和成功状态等元数据。记忆插件不把原文、模型回复或凭据复制进审计载荷。智能体工具由宿主的工具观察机制独立处理。

## 源码与边界

四个实现移植自 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness/tree/841f76d3c51966375ebed9b25512ebce4ac02079) 标签 `dsh-v0.2.3-alpha.3` 的 `dsh-compaction-basic`、`dsh-command-compact`、`dsh-compaction-tool-result-pruner` 和 `dsh-compaction-image-offload`，保留原 [MIT 许可证](LICENSE)、压缩事务、摘要封装和投影版本。继续使用宿主的 `dsh-compaction` 公共契约和 `dsh-token-meter` 服务。

- [命令](src/context/command/) 保留原始命令标识，`/compact`、`/压缩` 和菜单共用同一个处理器。
- [工具结果裁剪](src/context/pruning/) 默认在结果超过 8,192 字符时保留前 4,096 和后 1,024 字符。回放仍可读取原始结果。
- [图片管理](src/context/images/) 收到普通请求或摘要请求的 `IMAGE_OFFLOAD_REQUIRED` 时，按顺序将选中的输入图片替换为占位说明。沿用 `image/offload` 事件，不删除图片原件。
- [上下文预算](src/context/budget/) 统一设置预览、服务端校验、压缩触发和搜索结果的预算计算。
- [入口](src/index.ts) 挂载设置与历史工具，浏览器通过公开侧栏与主面板槽位注册页面。压缩引擎在各自预设内读取已生效的配置。
- [存储契约](src/contracts/persistence.ts) 通过 `memory.storage` 和 `memory.storage.state` 协作。V4 仅用于读写 `dsh_memory_compaction` 设置和读取当前线程的会话事件。无独立记忆表、向量服务或后台任务。

## 安装与生效范围

在已安装工作区依赖的版本目录中执行以下命令。最后一条命令应在独立的测试环境中运行。

```sh
pnpm --dir plugins --filter dsh-plugin-app-memory run check
pnpm --dir plugins --filter dsh-plugin-app-memory run pack
pnpm --dir plugins run check:packages --built dsh-plugin-app-memory
dsh plugin --profile web add "./plugins/.cache/packages/dsh-plugin-app-memory-$(cat plugins/packages/dsh-plugin-app-memory/version).tgz"
```

[构建脚本](scripts/presets.mjs) 从锁定版本的官方 Web 与 Base 发布包读取预设和宿主声明，生成 `lib/cordis.patch.yml`。standard、ptc、minimal、cordis 在各自隔离组内替换压缩引擎和手动命令。除 minimal 外的三个预设同时替换工具裁剪器。宿主停用官方图片处理，单独挂载一次本包的图片投影与恢复逻辑，存储服务未就绪时仍可回放。其他工具、命令、隔离和启停规则不变。移除 Bundle 并重启后恢复官方预设。

仅适用于这些标准预设。自定义预设、较高优先级的 Profile 配置、Windows 上另行注册的 Debian 预设需单独核对。若其他 Bundle 也覆盖同一预设的完整配置，启用前需检查合成结果。已有会话可能继续使用原预设版本，验收时请新建会话。
