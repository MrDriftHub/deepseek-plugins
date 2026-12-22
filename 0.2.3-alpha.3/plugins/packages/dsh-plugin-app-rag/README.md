# 知识库

`dsh-plugin-app-rag` 是 DSH `0.2.3-alpha.3` 的可选 Cordis Bundle。获授 `rag.library` 的账号可从侧栏进入「知识库」，创建知识库、上传文档或按资源权限检索。登录账号在对话中检索、打开引用和读取原件时按会话和文档归属校验，无需导航权限。

## 开发入口

- [客户端页面](src/client/Page.tsx) 组合 [文档](src/client/documents/DocumentList.tsx)和 [接口请求](src/client/transport/api.ts)，会话入口在 `client/session`。
- [服务装配](src/server/index.js) 连接 [请求处理](src/server/transport/http.js)、[业务服务](src/server/services/service.js)、[数据模型](src/server/contracts/state.js) 和 [存储接入](src/server/storage/repository.js)。存储服务由 Cordis 注入，运行时不导入其他插件代码。

## 使用

- 首页支持跨库检索，卡片开关决定该库是否参与当前账号的首页和会话工具检索。点击卡片可查看该库的文档，并在库内直接检索。库内检索始终限定在当前库，清空后回到文档列表。右上角「上传」支持本机文件和当前账号执行工作区内的相对路径。
- 公共库供获准账号读取；私有库仅库所有者可见。只有库所有者可以上传、管理队列、修改或删除库及文档。上传文档的可见范围和原件位置跟随知识库。作者记录保留上传时的身份。
- 在知识库卡片的操作菜单选择「删除」并确认，即可删除整个库。卡片显示「删除中」，服务随即关闭内容访问和新任务，结束在途作业，依次清理受管原件和临时文件、各向量存储中的该库向量，最后清理文档、分块和库记录。遇到断线时保留删除进度，重启或恢复连接后继续，库所有者也可以在卡片中重试。本机或工作区的导入源文件保留。
- 通过 LangChain.js 加载带文字层的 PDF、Word（DOC、DOCX）、CSV、PPTX、UTF-8 Markdown 和 TXT。CSV 保留记录定位，支持 UTF-8 与 GBK。DOC、CSV 和 PPTX 提供可高亮的正文预览，PPTX 以全文检索。单份上限 8 MiB。扫描件需先做 OCR。切片保留 PDF 物理页、章节或段落。结果行和聊天引用打开受鉴权的预览。文档列表和检索结果在当前面板整页阅读，聊天引用也使用同一阅读器。PDF 支持页码定位和缩放，DOCX 显示正文、标题与表格，Markdown 和 TXT 直接阅读。可在阅读器或文档「更多操作」下载原件。
- 本机可一次选最多 20 项。上传支持 ZIP、RAR（包括 RAR5）、7z、TAR、TAR.GZ、TAR.BZ2、TAR.XZ 和 TAR.ZST。每个压缩包上限 32 MiB，解压后最多 100 个条目和 64 MiB，单份文档仍限 8 MiB。包内只导入支持的普通文档。使用未加密的单卷包。
- 点击「上传」右上角的数字查看当前库中自己的上传队列。解压后的每份文件独立占一行，弹窗固定显示十行，更多文件可滚动查看。「操作」菜单可移动等待或失败的文件、移除单项，或重试可恢复的失败。等待、处理中和失败待处理的文件都计入角标；队列为空时隐藏角标。首次索引就绪后，文件自动出队并出现在文档列表。失败原因可在队列查看。
- 文档列表默认每页 50 条，可切换为 20 或 100 条。底部分页栏显示当前账号可见的文档总数。表头、检索框和分页栏固定，文档行在表格内滚动。
- 新入库或重新分块的文档会记录命中块在解析正文中的起止行。行号从 1 开始，含空行，PDF 换页也换行。检索返回 `startLine`、`endLine`、`totalLines`、`chunkIndex`、`chunkCharacters`、`totalChunks`、`totalCharacters`、`otherChunks` 和 `otherCharacters`。父子分块只计子块，全文按解析文本的 Unicode 码点计数，其他字符数为全文减当前块，重叠部分不累加。
- 无法唯一定位的片段仅显示统计数量，不推测行号。
- `rag_read` 可选 `startLine` 和 `endLine`，包含首尾两行，省略时分别从首行开始、到末行结束。指定 PDF 的 `page` 时在页内计行，按检索结果的全文行号扩读时请省略 `page`。返回本次读取的行数、字符数及所选范围内剩余的行数、字符数。单行未读完时，该行计入本次行数和剩余行数。若返回 `nextOffset`，保持其他参数不变，将其作为下次的 `offset` 续读。
- 会话工具 `rag_search` 省略 `query` 时列出当前账号已启用的库及简介。可传单个 `libraryId` 或非空 `libraryIds` 数组限定范围，两者互斥。传入问题后返回文件名、库名、文档作者、命中片段、位置、得分、供工具使用的 `path` 和供聊天引用的 `url`。将这一路径传给 `rag_read` 可从文档记录的 `parsed_text` 读取入库时提取的纯文本正文，单次默认最多返回 6000 个字符。两个工具都按当前会话账号校验权限，关闭库的检索开关也会停用工具对该库原件的读取。

## 会话中的知识库文件

在对话右上角打开会话面板，「环境」下方会列出本次会话通过 `rag_search` 命中或 `rag_read` 读取的文件。按文档 ID 去重并保留首次出现的顺序。点文件名在右侧阅读原文，选择另一份文件会复用当前预览页。无可见文件时隐藏此分区。

会话投影只向当前会话发送文件 ID。列表按登录账号的当前权限解析名称，原文由知识库阅读器再次鉴权。

## 知识库设置

知识库提供 `rag.settings` 槽位和设置接口。获授 `rag-evaluation.view` 与 `rag-evaluation.settings` 后，可从「知识库测评 → 设置」管理以下全站配置。服务端对设置和重建索引同步核验这两个页面权限。

| 页面 | 配置 |
| --- | --- |
| 向量模型 | OpenAI 协议接口填含 API 版本前缀的地址，Ollama 填服务根地址。OpenAI 的 `check_embedding_ctx_length` 默认为 `false`。插件直接发送检索文本和文档分块，保留换行，不把此选项传给模型接口。模型名由供应商提供。「测试」实际生成一个向量并显示维度，保存时复核。API 密钥保存在 Host 凭据服务。 |
| 重排模型 | 可选阿里云百炼、硅基流动、Ollama。切换供应商会填入示例模型和地址。密钥由凭据服务管理。「测试」只发送两条示例，保存非空模型后全局启用，清空模型后保存可关闭。 |
| 向量存储 | 首版提供 pgvector。可选择 HNSW 或精确检索，以及余弦或欧氏距离。独立向量库可填 `postgresql://用户名@主机:端口/数据库`，密码填「访问凭据」。可在此填写向量数据库中已有的 schema。部署也可以通过 `DSH_RAG_VECTOR_URL`、`DSH_RAG_VECTOR_SCHEMA` 单独指定向量连接和 schema。 |
| 清洗 | 在加载正文后、分块前执行标准清洗与自定义正则替换。可用样本文本预览当前规则。 |
| 文档分块 | 可选择递归切分、固定长度、按分隔符、按 Token、按文档结构、语义或父子分块。默认对完整正文递归切分，每块最多 800 个 Unicode 字符，相邻窗口重叠 100 个字符。父子分块默认父块 800/100、子块 250/40，仅索引子块，按父块去重，聊天返回命中片段及父块上下文。 |
| 检索 | 单次读取字符上限控制 `rag_read` 返回的正文字数，范围 1–100000，默认 6000。全文使用中文分词和 BM25，向量检索使用配置的距离度量。混合检索支持 RRF 或加权 RRF，可调全文和向量的比例。模型重排接收已授权的候选文本，成功时展示重排分。模型服务暂不可用时，混合检索或重排会提示实际采用的排序。 |
| 提示词 | 设置所有账号共用的知识库使用指引，最多 4000 个字符。默认留空。可直接输入，或按 Tab 填入淡色示例再编辑，清空并保存即可停用。 |

保存后，DSH 在下一次组装系统提示词时读取指引，仅在会话允许检索且所属账号有可用的已启用知识库时生效。指引按原文传入模型，请勿填写密钥或私有文档内容。它不更改工具定义、文件权限、检索参数或测评出题提示词。

分隔符按字面匹配，支持 `\n` 和 `\t`。Token 模式内置 cl100k_base 和 o200k_base 词表，按完整字符切分。结构模式保留 PDF 页、Word 和 Markdown 标题层级、TXT 段落。语义模式使用当前向量模型计算相邻句子的余弦相似度，低于阈值时分块，默认阈值为 0.75。两种模式都遵守最大长度。

### 重排连接

- 阿里云百炼默认使用 `qwen3-rerank`。可填业务空间的 DashScope 域名或完整的 `/api/v1/services/rerank/text-rerank/text-rerank` 地址。支持兼容接口的模型也可填写以 `/compatible-api/v1/reranks` 结尾的完整地址。
- 硅基流动默认使用 `Qwen/Qwen3-Reranker-8B` 和 `https://api.siliconflow.cn/v1/rerank`。切换供应商后需重新配置密钥。
- 选择 Ollama 时，需自行提供支持 `/v1/models` 和 `/v1/rerank` 的服务，模型名称须与服务返回的名称一致。

### 清洗规则

清洗设置对所有用户生效。上传入队和发起重新分块时，系统会同时记录当时的清洗和分块设置，压缩包内文件和重试任务沿用同一份设置。保存设置不会重建已有文档，切换向量模型也不会重新清洗。旧任务未记录清洗配置时继续沿用原有逻辑。

- 默认合并行内多余空格，连续空行保留一行，移除替换字符 `�`、异常控制符和零宽空格。标准清洗保留行首缩进、制表符和 Markdown 围栏代码。乱码清理无法还原解码时已丢失的字。
- 「清理链接」和「清理路径」默认关闭，可分别开启。开启后按文本语法移除识别到的全部对应地址，包括可用和残缺的地址。系统不访问网址，也不检查文件是否存在。
- 「清理链接」处理正文中的网址、HTML 超链接和图片、Markdown 行内链接和引用、Word 超链接等。保留可读的显示文字和图片说明，例如 `[手册](https://example.org/doc)` 清洗后保留「手册」。
- 「清理路径」处理 Windows 盘符路径、网络共享路径、macOS 和 Linux 绝对路径、相对路径及 `file:` 地址。带空格的路径可用引号包裹。正文中的日期、分数和单位也会带斜杠，不能明确识别的短语会保留。
- 如需同时去掉网址和文件路径，请开启两项。两项也会清理 Markdown 围栏代码中的地址，保留代码的缩进和空行。清洗针对加载后提取的文本，支持其中的 HTML 语法。
- 正则规则在标准清洗后顺序执行，最多 12 条。输入 JavaScript 表达式正文，不带两侧斜杠。默认标志 `gm` 表示全局、多行，支持 `i` 和 `s`，始终按 Unicode 码点匹配。表达式最多 256 个字符，替换文本最多 128 个字符。留空即删除，支持 `$1`、`$<name>`、`$&`、`$$`、`\n` 和 `\t`。例如，使用 `^第\s*\d+\s*页$` 删除独占一行的页码。自定义规则也作用于代码文本。PDF 按页、CSV 按记录处理，不跨页或跨记录匹配。
- 在正则规则区内滚动可查看、调整规则。将最多 4000 个字符的原文粘贴到「清洗前原文」，点击「预览」即可对照「清洗后原文」。两侧可分别滚动。样本只发到当前 Web 服务按纯文本处理，不写入设置、知识库或模型。清洗在独立线程中运行，超时或结果过长会停止。若清洗后正文为空，文档不会发布为空索引。
- 清洗只改变入库正文与分块，原始文件不变。`rag_read`、命中行号和字符数以同一份清洗后的正文为准。重新分块成功时，新正文与新索引一起生效，失败时仍可检索和读取旧版本。

### 切换向量模型

「知识库测评 → 设置 → 向量模型」对所有用户的公共和私有知识库统一生效，文档访问权限保持不变。更换供应商、接口地址、模型名称或实测维度后，点击「保存」会弹出全局切换确认框。请核对目标模型和服务地址，确认有权将所有用户已发布文档的分块发送给该服务。取消后保留草稿。

已有文档时首次启用向量模型也需要确认。设置接口要求这些操作在请求顶层传入 `confirmGlobal: true` 和对应的 `revision`。未确认返回 HTTP 428，设置已变更返回 HTTP 409。测试仅探测输出维度。只更新密钥或更换重排模型不会触发全库向量化。

- 构建期间继续使用当前模型检索。后台复用已有分块，父子分块只计算子块，每批最多 32 个。上传和重新分块产生的新版本也会在切换前核对。向量存储在切换期间暂时锁定。
- 可随时关闭设置页。返回向量模型页查看进度、成功数和失败数。服务重启后继续未完成的任务。失败时保留原模型，重试会复核已完成的文档并补齐缺失向量。取消后继续使用当前模型，后台回收不再需要的候选向量。
- 全部有效文档的向量数量和编号通过校验后，统一切换模型，后台清理旧索引和不再使用的凭据。如需再次使用原来的模型，重新配置并确认切换，系统会重新生成向量。

部署人员须在所选向量数据库启用 `vector` 扩展。向量表在指定的已有 schema 下创建，首次创建向量索引的账号需有建表、建索引权限。向量模型单独测试并保存实测输出维度。pgvector 使用全精度 vector，选择 HNSW 时，2001 至 16000 维自动用完整向量执行精确检索。模型服务接收测试文本和获准索引的文档片段，请选用部署方认可的端点。更换向量存储并沿用原模型时，须先迁移向量以及对应的空间、模型标识、文档代次和切片序号。切换前插件核对目标库中对应的向量。

### 业务存储

[知识库存储](src/server/storage/repository.js) 通过 [`persistence.rag`](src/contracts/persistence.ts) 使用统一业务库。服务端校验数据空间和路由标记，管理端只配置向量与模型等业务选项。原件通过 `platform.accountFiles` 保存在 SSH 环境，向量存储单独配置。

## 数据和公开服务

| 数据或操作 | 归属 |
| --- | --- |
| 知识库、文档、分块版本 | 使用 PostgreSQL 业务存储时，已有业务 schema 下的 `rag_libraries`、`rag_documents`、`rag_generations` 保存库与文档的作者、可见范围、定位受管原件所需的库 ID、文档 ID 和文件名、处理状态以及生效和正在构建的分块版本。其他后端沿用 `ui_rag` 数据域 |
| 检索开关、导入队列和向量清理记录 | 保存在当前账号和部署对应的 `ui_rag` 数据域。向量数值由独立配置的向量服务保存 |
| 分块与正文 | 使用 PostgreSQL 业务存储时，当前业务 schema 的 `rag_chunks` 保存每个分块的定位、词频及检索索引，`rag_chunk_bodies` 保存正文。其他持久化后端使用各自的分块存储 |
| 已配置本地存储的原件 | 宿主隔离的 `fs` 服务在 `$DSH_HOME/ui-rag/<数据空间 ID>/` 下管理原件。公共目录为 `public/.rag`，私有目录为 `accounts/<账号 ID>/.rag`，按库 ID 和文档 ID 存放 |
| SSH 公共原件 | 通过部署管理员的 SSH 文件服务写入 `/home/.rag/<库 ID>/<文档 ID>.<扩展名>`。普通 SSH 成员可读 |
| SSH 私有原件 | 所有者真实 SSH 家目录下的 `.rag/<库 ID>/<文档 ID>.<扩展名>`。部署管理员使用 `/root/.rag` |
| 工作区中已有的文件 | 经该账号的工作区文件服务校验位置、版本和大小，导入时为知识库创建独立原件。原工作区文件仍由原服务管理 |
| 上传队列和临时文件 | 队列通过 `storageDomain` 持久化到 `ui_rag` 并在重启后继续。每份文档有独立的状态、顺序和重试次数，账号与库各自隔离。中央 Host 的临时目录只保存待处理和可重试的上传源，解压在受限子进程逐份读取，原件沿用受管文件服务 |
| 向量 | `vectorStores` 独立适配器，只接收向量、空间、模型索引标识、文档代次和切片序号。它与元数据服务可以指向不同的数据库 |
| 身份和原文 | WebServer 的受认证路由，`userAuth.identityOf` 校验 Web 身份，`platform.sessionOwnership` 和 `userAuth.authorizeUser` 校验工具身份。索引候选、结果和原文读取都校验当前授权范围 |

新数据空间默认使用 `platform.accountFiles`。工作区导入和私有原件读写使用 `withFiles`，公共原件使用 `withSharedFiles`，校验摘要后才通过 `publishReadable` 开放读取。账号文件服务不可用时，相关操作等待恢复或返回错误，原件不会改存 Web 主机。已有本地存储配置保持不变。更换业务数据库不搬移文件或重建向量。

私有文件使用所有者的 Linux 身份，家目录权限为 0700。普通成员之间由 SSH 系统权限隔离。同一账号的用户和智能体拥有相同的文件权限，root 可以访问所有原件。页面和工具仍按知识库权限鉴权。读取和删除前校验原件摘要，外部修改后的原件需要先核实内容。

备份时需同时保留公共原件目录、存放私有原件的账号家目录、业务库和向量库。可通过 `DSH_RAG_WEB_ORIGIN` 指定聊天引用使用的 Web 地址。

压缩包导入使用中央 Docker 镜像的 `libarchive13`。成功、移除、不可重试或账号永久删除后清理临时源。可重试的失败源保留 24 小时，每项最多可重试两次，失败项可移除，已结束批次的回执保留 7 天。解压后的文档异步暂存，待清单持久化后逐份入库。

库所有者主动变更知识库的可见范围时，文档先退出读取和检索。仅编辑库名或简介不会改变原件的可见范围。服务将原件复制到目标空间，校验 SHA-256 并移除源文件后发布新权限。遇到断线或摘要不符时保留记录，核对并完成转移后恢复读取。停用插件保留数据，重新启用后继续未完成的操作。

删除工作区只影响工作区登记。导入已经生成独立原件，工作区的移除、原文件改名或删除均不会移除知识库原件。

永久删除账号后，公共资料由部署管理员接管，保留原作者记录。私有资料撤销访问，SSH 私有原件随账号家目录归档，归档文件的清理由账号生命周期服务负责。知识库在 30 天保留期后清理私有记录及索引。

## 扩展接口

扩展以独立的 Cordis Bundle 安装。只使用宿主的槽位、服务和事件，无须导入本包模块。未安装扩展时，知识库保留原有操作，不创建监测表或写入测评记录。

### 客户端槽位

[设置表单](src/client/settings/Settings.tsx) 由知识库注册为 `rag.settings` 组件工厂。客户端服务 `rag.settings.state` 仅在有权使用时发布只读槽位名 `slot`。消费者通过 Cordis 订阅服务生命周期，按需调用 `renderFactorySlot(slot, {})`。表单自行读取配置、维护草稿和处理版本冲突，不向调用方传递配置或密钥。登录身份和 `rag.settings` 授权决定表单是否挂载。保存、校验、预览及权限复核均由知识库负责。

四个操作槽位均为 `list`，用插件专属的 `id` 和 `order` 注册。组件直接从 React props 读取下表所列字段，并通过 `openPage(key, params?)` 打开扩展页。

| 名称 | 位置 | 入口数据 |
| --- | --- | --- |
| `rag.home.actions` | 知识库首页「创建」旁 | 无额外字段 |
| `rag.library.actions` | 可用库详情页「返回」旁 | `library` |
| `rag.search.actions` | 成功检索的结果顶部，含零命中 | `search`、指定库时的 `library` |
| `rag.search.hit.actions` | 单条命中的预览链接外 | 同检索结果，另有 `hit`、从 1 开始的 `rank` |
| `rag.page` | 占用知识库主区域，按 `key` 注册 | 入口数据、`params` 和 `back()` |

`library` 提供 `id`、`name`、`visibility`、`owned`。`search` 包含提交时的 `query`、关联检索事件的 `requestId`、只读 `scope` 和 `hits`。`scope.kind` 为 `enabled` 或 `selected`，`scope.libraryIds` 记录本次检索的实际范围，包含没有命中的库。通过检索入口打开的 `rag.page` 也能读取该范围。命中项的 `id` 是文档 ID，另有 `libraryId`、`generation`、`chunkId` 和可选的 `parentChunkId`。分块标识只在对应索引版本内有效。扩展应自行鉴权，避免将当前账号的问题和命中正文自动写入日志。

```js
// 扩展的客户端 apply(ctx) 中。Open 和 Panel 为扩展自己的 React 组件。
ctx.slots.inject('rag.library.actions', () => ctx.slots.register({
  name: 'rag.library.actions', id: 'example.open', order: 10,
}, Open))
ctx.slots.inject('rag.page', () => ctx.slots.register({
  name: 'rag.page', key: 'example.panel',
}, Panel))
```

`Open({ openPage, library })` 点击时调用 `openPage('example.panel')`。在 `Panel({ back, library, params })` 中调用 `back()` 可返回原位置。移除或替换当前页注册也会自动退出旧页面。槽位随账号授权和 RAG 的启停而注册或撤销。

### Host 检索服务

用 `ctx.inject(['rag.retrieval'], active => { ... })` 管理服务生命周期，通过 `active.get('rag.retrieval')` 获取服务，按实际用到的方法检查能力。所有方法返回 Promise。首参必须是宿主认证过的当前请求 Peer。不得从请求正文接受账号或 Peer。异步任务须处理会话撤销、权限变更及服务停用。

| 方法 | 返回内容 |
| --- | --- |
| `listLibraries(peer, { includeCounts?, signal? }?)` | 当前账号可见的库数组，含开关状态。默认带文档计数，传 `includeCounts: false` 可跳过文档统计 |
| `resolveScope(peer, { libraryId?, libraryIds?, signal? }?)` | 返回经授权的 `{ kind, libraryIds }`，适合在测评开始时固定库范围 |
| `getLibrary(peer, id)` | 单个可读库的信息 |
| `listDocuments(peer, { libraryId, query?, page?, pageSize?, signal? })` | 指定库内当前账号可见的文档，返回 `{ documents, page, pageSize, total }`，每项仅含 `id`、`libraryId` 和 `name` |
| `resolveDocuments(peer, { libraryId, documentIds, signal? })` | 最多 100 个文档 ID。只返回当前库仍可读的已发布文档 ID 与名称 |
| `listDocumentChunks(peer, { libraryId, documentId, view?, signal? })` | 校验账号权限和已发布文档，返回 `{ name, chunkIds }`。默认 `indexed` 按顺序给出检索块，`context` 在父子策略下按原文顺序给出去重后的父块，其他策略不变。通过 `readChunks` 读取正文 |
| `readChunks(peer, { libraryId, references, signal?, purpose?, runId?, taskId? })` | 最多 50 组 `{ documentId, chunkId }`，按输入顺序返回名称与片段正文。已失效或不可读的引用返回 `null`。服务端可用 `purpose` 标明 `generation` 或 `report`，其余归入 `plugin`，此标记不改变授权 |
| `getConfig(peer)` | 配置版本、检索模式、融合参数、候选数、返回数、模型标识和维度，不含地址和凭据 |
| `search(peer, { query, libraryId?, libraryIds?, detailed?, overrides?, signal?, runId?, taskId? })` | `requestId`、`scope`、`results`、可选 `notice` 和按需返回的 `details` |

`listDocuments` 沿用库内文档列表的权限和排序，先按文件名筛选，再统计和分页。省略 `query` 或只输入空白时列出全部可见文件。关键词最多 1000 个字符，以空白分隔，文件名须包含所有关键词，忽略大小写和词序，`%` 和 `_` 按字面匹配。供文件选择器使用的服务接口未指定分页时返回第 1 页、每页 20 条，可显式传入 1 至 100 条，超出末页时返回末页。文件选择器可优先展示这些结果，再用同一库的 `search` 补充正文命中，按文档 `id` 去重，只显示文件名。

公开服务的单次 `overrides` 接受 `mode`（text、vector 或 hybrid）、`limit`（1 至 50 且不超过参与检索的各路候选数）和配置 `revision`。传 `rerank: false` 可对选择器的全文补查关闭重排。版本变化时拒绝旧配置的请求，详细结果记录实际参数。该选项不会写入全局设置，普通网页检索和会话检索保持原有行为。

省略范围时，`resolveScope` 和 `search` 使用账号全部已启用且可读的库（`enabled`）。传非空 `libraryIds` 数组时，逐个校验已启用、可读和可用状态，按 ID 去重（`selected`）。无效或无权访问的选择整体拒绝。单库页面与 Host 调用的 `libraryId` 用于显式打开可读库，不能与数组同时传入。会话工具按账号开关限制两种指定方式。

```js
const scope = await rag.resolveScope(peer, { libraryIds: [a, b], signal })
const result = await rag.search(peer, { query, libraryIds: scope.libraryIds, detailed: true, signal })
```

同一次请求只在所选库的已发布文档上执行全文和向量召回，跨库统一融合、重排并取 Top K。空结果也附带实际范围。监测事件沿用 `enabled`、`filtered` 和 `library`，多库筛选使用 `filtered`，不广播库 ID 列表。

`results` 中的 `text` 为命中正文，父子分块可附加父块 `context`。预览使用受鉴权的 `url`。启用 `detailed: true` 后，`details` 包含本次配置、耗时、数量、降级阶段，以及 `text`、`vector`、`fusion`、`rerank`、`final` 五个排名数组。每项包含库、文档、索引版本及分块标识，`rank` 从 1 开始，`score` 为该阶段原始分值。未执行的阶段返回空数组，最终列表对应 `results`。普通网页与聊天工具不返回候选明细。

### Host 事件

通过 `ctx.on('rag/search-finished', handler)` 等订阅。事件在操作结束后异步分发，监听失败不影响业务结果。事件只供实时观察，无持久化、重放或投递保证。监听方需按账号和库权限控制数据展示。

- 公共字段包括 `version`、`requestId`、`timestamp`、`durationMs`、`source`、`stage`、`status`。状态取 `success`、`failed` 或 `cancelled`。事件不含用户问题、正文、文件名、路径、账号、凭据和原始错误消息。
- `rag/search-finished` 对应已进入检索的网页请求、聊天检索和公开服务调用，来源分别为 `web`、`tool`、`evaluation`。无问题的列库操作不计入检索。`scope` 区分库内、指定范围和启用库，指定库通过鉴权后含 `libraryId`。`config` 为实际使用的配置摘要，`counts` 为各路候选和最终返回数，`timingsMs` 为分阶段耗时，`degraded` 记录降级的阶段。成功降级仍为 `success`。
- `rag/index-finished` 对应每次文档索引尝试，来源为 `import` 或 `background`。按实际进度包含库、文档、索引版本、分块策略、是否复用分块、分块数和已写入向量数。失败阶段可区分解析、分块、向量化、写入和发布。
- `rag/read-finished` 在读取结束时发送。聊天工具 `rag_read` 记为 `tool`，网页预览正文记为 `preview`，公开服务 `readChunks` 按调用记为 `generation`、`report` 或 `plugin`。按实际可用信息附带已授权的库 ID、字符数和续读状态，单文件工具及预览可附带文档 ID。书目查询、预览页面外壳、版本检查及原件下载不产生读取事件。

## 构建和安装

从本版本的 `plugins/` 目录执行。

```sh
pnpm --filter dsh-plugin-app-rag run check
pnpm --filter dsh-plugin-app-rag run pack
```

候选归档位于 `.cache/packages/`。按项目离线更新流程安装归档。独立部署可使用官方 CLI 的 `dsh plugin --profile <名称> add <归档绝对路径>`，按 Profile 管理流程启用 Bundle。工作区导入使用执行服务，智能体工具使用会话归属及账号服务，删号归档使用账号生命周期服务。

## 设置与凭据

知识库通过 `rag.settings` 和 `rag.settings.state` 提供设置页面及状态，测评插件在「读取」后挂载「设置」。七个二级标签与监控中心一致，表单最大宽度为 760px。`persistence.rag` 限定知识库的 `ui_rag` 配置域和 `dsh_rag_credentials` 加密凭据。部署可用 `DSH_RAG_WEB_ORIGIN` 指定引用链接的来源地址。原件继续通过 `platform.accountFiles` 存在账号的 SSH 环境。

## 安全审计

通过可选的 `monitoring.events` 记录网页和工具的业务操作。问答检索与读取记录本次输入、实际返回的命中、上下文或正文及错误，沿用工具和账号现有的范围与字数限制。用宿主的会话和调用 ID 关联问答。测评插件可在检索与片段读取时传入 `runId` 或 `taskId` 关联测评或出题任务，这两个字段不参与授权。

库和文档变更、导入队列与索引、设置测试与保存、文本向量化和候选重排单独记录。设置按业务字段记录，排除连接地址、密钥和凭据引用。原件下载和二进制预览记录文件信息，不保存原件字节。检索正文、向量和模型输入输出可能占用较多审计存储，授予安全审计页权限前应确认能否查看全站数据。统计事件仍只发布运行指标，未安装审计服务时各项功能可单独运行。
