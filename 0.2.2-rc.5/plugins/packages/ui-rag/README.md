# 知识库

`dsh-plugin-ui-rag` 是 DSH `0.2.2-rc.5` 的可选 Cordis Bundle。已批准的账号可以从侧栏进入「知识库」，创建有作者和简介的库，上传文档，或按当前账号权限检索内容。

## 使用

- 首页支持跨库检索，卡片开关决定该库是否参与当前账号的首页和会话工具检索。点击卡片可查看该库的文档，并在库内直接检索。库内检索始终限定在当前库，清空后回到文档列表。右上角「上传」支持本机文件和当前账号执行工作区内的相对路径。
- 公共库供获准账号读取；私有库仅库所有者可见。只有库所有者可以上传、管理队列、修改或删除库及文档。上传文档的可见范围和原件位置跟随知识库。作者记录保留上传时的身份。
- 在知识库卡片的操作菜单选择「删除」并确认，即可删除整个库。卡片显示「删除中」，服务随即关闭内容访问和新任务，结束在途作业，依次清理受管原件和临时文件、各向量存储中的该库向量，最后清理文档、分块和库记录。遇到断线时保留删除进度，重启或恢复连接后继续，库所有者也可以在卡片中重试。本机或工作区的导入源文件保留。
- 通过 LangChain.js 加载带文字层的 PDF、Word（DOC、DOCX）、CSV、PPTX、UTF-8 Markdown 和 TXT。CSV 保留记录定位，支持 UTF-8 与 GBK。DOC、CSV 和 PPTX 提供可高亮的正文预览，PPTX 以全文检索。单份上限 8 MiB。扫描件需先做 OCR。切片保留 PDF 物理页、章节或段落。结果行和聊天引用打开受鉴权的预览。文档列表和检索结果在当前面板整页阅读，聊天引用也使用同一阅读器。PDF 支持页码定位和缩放，DOCX 显示正文、标题与表格，Markdown 和 TXT 直接阅读。可在阅读器或文档「更多操作」下载原件。
- 本机可一次选最多 20 项。上传支持 ZIP、RAR（包括 RAR5）、7z、TAR、TAR.GZ、TAR.BZ2、TAR.XZ 和 TAR.ZST。每个压缩包上限 32 MiB，解压后最多 100 个条目和 64 MiB，单份文档仍限 8 MiB。包内只导入支持的普通文档。使用未加密的单卷包。
- 点击「上传」右上角的数字查看当前库中自己的上传队列。解压后的每份文件独立占一行，弹窗固定显示十行，更多文件可滚动查看。「操作」菜单可移动等待或失败的文件、移除单项，或重试可恢复的失败。等待、处理中和失败待处理的文件都计入角标；队列为空时隐藏角标。首次索引就绪后，文件自动出队并出现在文档列表。失败原因可在队列查看。
- 文档列表默认每页 20 条，可切换为 50 或 100 条。底部分页栏显示当前账号可见的文档总数。表头、检索框和分页栏固定，文档行在表格内滚动。
- 新入库或重新分块的文档会记录命中块在解析正文中的起止行。行号从 1 开始，含空行，PDF 换页也换行。检索返回 `startLine`、`endLine`、`totalLines`、`chunkIndex`、`chunkCharacters`、`totalChunks`、`totalCharacters`、`otherChunks` 和 `otherCharacters`。父子分块只计子块，全文按解析文本的 Unicode 码点计数，其他字符数为全文减当前块，重叠部分不累加。
- 无法唯一定位的片段仅显示统计数量，不推测行号。
- `rag_read` 可选 `startLine` 和 `endLine`，包含首尾两行，省略时分别从首行开始、到末行结束。指定 PDF 的 `page` 时在页内计行，按检索结果的全文行号扩读时请省略 `page`。返回本次读取的行数、字符数及所选范围内剩余的行数、字符数。单行未读完时，该行计入本次行数和剩余行数。若返回 `nextOffset`，保持其他参数不变，将其作为下次的 `offset` 续读。
- 会话工具 `rag_search` 省略 `query` 时列出当前账号已启用的库及简介。可传单个 `libraryId` 或非空 `libraryIds` 数组限定范围，两者互斥。传入问题后返回文件名、库名、文档作者、命中片段、位置、得分、供工具使用的 `path` 和供聊天引用的 `url`。将这一路径传给 `rag_read` 可从文档记录的 `parsed_text` 读取入库时提取的纯文本正文，单次默认最多返回 6000 个字符。两个工具都按当前会话账号校验权限，关闭库的检索开关也会停用工具对该库原件的读取。

## 管理员设置

管理员从「设置 → RAG」打开以下七页。

| 页面 | 配置 |
| --- | --- |
| 数据库存储 | 「存储引擎」列出已注册的业务数据库，目前支持 PostgreSQL。新建连接时填写 `postgresql://用户名@主机:端口/数据库`、已有的独立 Schema 和密码。支持 TLS 证书验证。测试会回滚建表操作，保存后立即生效。密码由宿主凭据服务保存。 |
| 向量模型 | OpenAI 协议接口填含 API 版本前缀的地址，Ollama 填服务根地址。OpenAI 的 `check_embedding_ctx_length` 默认为 `false`。插件直接发送检索文本和文档分块，保留换行，不把此选项传给模型接口。模型名由供应商提供。「测试」实际生成一个向量并显示维度，保存时复核。API 密钥保存在 Host 凭据服务。 |
| 重排模型 | Jina AI、Cohere 或使用相同请求格式的自托管服务。填写模型名和完整的 `/v1/rerank` 或 `/v2/rerank` 地址，密钥存入 Host 凭据服务。保存非空模型后自动参与检索，清空模型并保存即关闭。「测试」用两条示例比较相关性。 |
| 向量存储 | 首版提供 pgvector。可选择 HNSW 或精确检索，以及余弦或欧氏距离。独立向量库可填 `postgresql://用户名@主机:端口/数据库`，密码填「访问凭据」。可在此填写向量数据库中已有的 schema。部署也可以通过 `DSH_RAG_VECTOR_URL`、`DSH_RAG_VECTOR_SCHEMA` 单独指定向量连接和 schema。 |
| 文档分块 | 可选择递归切分、固定长度、按分隔符、按 Token、按文档结构、语义或父子分块。默认对完整正文递归切分，每块最多 800 个 Unicode 字符，相邻窗口重叠 100 个字符。父子分块默认父块 800/100、子块 250/40，仅索引子块，按父块去重，聊天返回命中片段及父块上下文。 |
| 检索 | 单次读取字符上限控制 `rag_read` 返回的正文字数，范围 1–100000，默认 6000。全文使用中文分词和 BM25，向量检索使用配置的距离度量。混合检索支持 RRF 或加权 RRF，可调全文和向量的比例。模型重排接收已授权的候选文本，成功时展示重排分。模型服务暂不可用时，混合检索或重排会提示实际采用的排序。 |
| 提示词 | 设置所有账号共用的知识库使用指引，最多 4000 个字符。默认留空。可直接输入，或按 Tab 填入淡色示例再编辑，清空并保存即可停用。 |

保存后，DSH 在下一次组装系统提示词时读取指引，仅在会话允许检索且所属账号有可用的已启用知识库时生效。指引按原文传入模型，请勿填写密钥或私有文档内容。它不更改工具定义、文件权限、检索参数或测评出题提示词。

分隔符按字面匹配，支持 `\n` 和 `\t`。Token 模式内置 cl100k_base 和 o200k_base 词表，按完整字符切分。结构模式保留 PDF 页、Word 和 Markdown 标题层级、TXT 段落。语义模式使用当前向量模型计算相邻句子的余弦相似度，低于阈值时分块，默认阈值为 0.75。两种模式都遵守最大长度。

上传时保存本次分块参数。新的分块设置从下一次上传起生效。

部署人员须在所选向量数据库启用 `vector` 扩展。向量表在指定的已有 schema 下创建，首次创建向量索引的账号需有建表、建索引权限。向量模型单独测试并保存实测输出维度。pgvector 使用全精度 vector，选择 HNSW 时，2001 至 16000 维自动用完整向量执行精确检索。模型服务接收测试文本和获准索引的文档片段，请选用部署方认可的端点。更换向量存储并沿用原模型时，须先迁移向量以及对应的空间、模型标识、文档代次和切片序号。切换前插件核对目标库中对应的向量。

### 独立业务数据库

建议在创建第一个知识库前配置业务数据库。已有 PostgreSQL 部署会显示当前连接地址和架构，凭据留空可直接测试或保留连接。尚未配置数据库时，地址为空，已有数据保持原位。

业务数据库适配器在 `src/server/storage/business-database.js` 的 `databaseStores` 中注册。每个适配器提供显示名称、表单默认值、配置校验和连接生命周期。向量存储使用独立的 `vectorStores` 注册表。

新接入 PostgreSQL 时，插件在指定 Schema 内维护下列五张业务表，并用 `rag_storage_meta` 核对数据空间和写入实例。该 Schema 需要使用、建表和读写权限，无需安装 vector 扩展。请与宿主持久化表分开。连接加密默认关闭，远程部署建议选择 TLS 并配置信任的证书。

已有库、文档、导入任务或向量清理记录时，直接切换数据来源会被拦截。可以测试其他连接，也可以更新在本页创建的连接密码。连接配置、数据空间 ID、导入队列、检索开关和向量清理记录仍随宿主保存。恢复时同时保留宿主存储域和凭据。独立库不可用或标识不一致时，插件停止加载，避免写入空库。

## 数据和公开服务

| 数据或操作 | 归属 |
| --- | --- |
| 知识库、文档、分块版本 | 使用 PostgreSQL 业务存储时，已有业务 schema 下的 `rag_libraries`、`rag_documents`、`rag_generations` 保存库与文档的作者、可见范围、定位受管原件所需的库 ID、文档 ID 和文件名、处理状态以及生效和正在构建的分块版本。其他后端沿用 `ui_rag` 数据域 |
| 检索开关、导入队列和向量清理记录 | 保存在当前账号和部署对应的 `ui_rag` 数据域。向量数值由独立配置的向量服务保存 |
| 分块与正文 | 使用 PostgreSQL 业务存储时，当前业务 schema 的 `rag_chunks` 保存每个分块的定位、词频及检索索引，`rag_chunk_bodies` 保存正文。其他持久化后端使用各自的分块存储 |
| 本地原件 | 宿主隔离的 `fs` 服务在 `$DSH_HOME/ui-rag/<数据空间 ID>/` 下管理原件。公共目录为 `public/.rag`，私有目录为 `accounts/<账号 ID>/.rag`，按库 ID 和文档 ID 存放 |
| SSH 公共原件 | SSH 主机上的 `/home/.rag/<库 ID>/<文档 ID>.<扩展名>`。SSH 账号可直接读取，挂载为只读 |
| SSH 私有原件 | SSH 主机上 RAG 服务视图内的 `/home/<SSH 用户名>/.rag/<库 ID>/<文档 ID>.<扩展名>`，部署管理员使用 `/root/.rag/<库 ID>/<文档 ID>.<扩展名>`。库所有者通过鉴权接口读取 |
| 工作区中已有的文件 | 经该账号的工作区文件服务校验位置、版本和大小，导入时为知识库创建独立原件。原工作区文件仍由原服务管理 |
| 上传队列和临时文件 | 队列通过 `storageDomain` 持久化到 `ui_rag` 并在重启后继续。每份文档有独立的状态、顺序和重试次数，账号与库各自隔离。中央 Host 的临时目录只保存待处理和可重试的上传源，解压在受限子进程逐份读取，原件沿用受管文件服务 |
| 向量 | `vectorStores` 独立适配器，只接收向量、空间、模型索引标识、文档代次和切片序号。它与元数据服务可以指向不同的数据库 |
| 身份和原文 | WebServer 的受认证路由，`userAuth.identityOf` 校验 Web 身份，`platform.sessionOwnership.v1` 和 `userAuth.authorizeUser` 校验工具身份。索引候选、结果和原文读取都校验当前授权范围 |

没有专用 SSH 文件服务的新安装默认使用本地文件服务。该目录应置于普通工作区之外，并和宿主数据一起持久化。首次上传前配置好 `ui-rag-transport/endpoint` 并重启可启用 SSH 服务。已有 SSH 部署沿用原服务，连接中断不会改写到本地。更换业务数据库不搬移文件或重建向量。账号授权仍依赖 `userAuth`，从工作区导入还需要对应账号的工作区服务。

使用 SSH 时，原件由 SSH 主机上的文件服务写入，中央 RAG 使用双向 TLS 连接。公共目录以只读卷挂入 SSH 执行容器。私有原件卷仅挂入文件服务，SSH 中同名的受保护目录不包含原件，root 智能体也通过知识库工具读取获准内容。页面操作校验登录会话、同源请求和库所有权。受鉴权的聊天预览链接在每次打开时复核权限。

部署步骤见 [SSH 主机上的知识库原件存储](../../../docker/rag-storage/README.md)。

压缩包导入使用中央 Docker 镜像的 `libarchive13`。成功、移除、不可重试或账号永久删除后清理临时源。可重试的失败源保留 24 小时，每项最多可重试两次，失败项可移除，已结束批次的回执保留 7 天。解压后的文档异步暂存，待清单持久化后逐份入库。

库所有者主动变更知识库的可见范围时，文档先退出读取和检索。仅编辑库名或简介不会改变原件的可见范围。服务将原件复制到目标空间，校验 SHA-256 并移除源文件后发布新权限。遇到断线或摘要不符时保留记录，确认迁移完成后恢复读取。停用插件保留数据，重新启用后继续未完成的操作。

删除工作区只影响工作区登记。导入已经生成独立原件，工作区的移除、原文件改名或删除均不会移除知识库原件。

永久删除账号后，插件通过 `platform.accountLifecycle.v1` 核对删除记录和账号状态。公共库和已发布的公共文档交给固定部署管理员管理，作者姓名与 ID 保留。私有资料撤销访问并移除检索索引，受管原件从归档起保留 30 天，到期清理原件和记录。暂时停用账号保留其资料。事件通知、启动和每分钟的复核会继续未完成的清理，暂时离线的向量库也保留待清理记录。

## 扩展接口 v1

扩展以独立的 Cordis Bundle 安装。只使用宿主的槽位、服务和事件，无须导入本包模块。未安装扩展时，知识库保留原有操作，不创建监测表或写入测评记录。

### 客户端槽位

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

用 `ctx.inject(['rag.retrieval.v1'], active => { ... })` 管理服务生命周期，通过 `active.get('rag.retrieval.v1')` 获取 `version === 1` 的服务。所有方法返回 Promise。首参必须是宿主认证过的当前请求 Peer。不得从请求正文接受账号或 Peer。异步任务须处理会话撤销、权限变更及服务停用。

| 方法 | 返回内容 |
| --- | --- |
| `listLibraries(peer, { includeCounts?, signal? }?)` | 当前账号可见的库数组，含开关状态。默认带文档计数，传 `includeCounts: false` 可跳过文档统计 |
| `resolveScope(peer, { libraryId?, libraryIds?, signal? }?)` | 返回经授权的 `{ kind, libraryIds }`，适合在测评开始时固定库范围 |
| `getLibrary(peer, id)` | 单个可读库的信息 |
| `listDocuments(peer, { libraryId, query?, page?, pageSize?, signal? })` | 指定库内当前账号可见的文档，返回 `{ documents, page, pageSize, total }`，每项仅含 `id`、`libraryId` 和 `name` |
| `resolveDocuments(peer, { libraryId, documentIds, signal? })` | 最多 100 个文档 ID。只返回当前库仍可读的已发布文档 ID 与名称 |
| `listDocumentChunks(peer, { libraryId, documentId, view?, signal? })` | 校验账号权限和已发布文档，返回 `{ name, chunkIds }`。默认 `indexed` 按顺序给出检索块，`context` 在父子策略下按原文顺序给出去重后的父块，其他策略不变。通过 `readChunks` 读取正文 |
| `readChunks(peer, { libraryId, references, signal?, purpose? })` | 最多 50 组 `{ documentId, chunkId }`，按输入顺序返回名称与片段正文。已失效或不可读的引用返回 `null`。服务端可用 `purpose` 标明 `generation` 或 `report`，其余归入 `plugin`，此标记不改变授权 |
| `getConfig(peer)` | 配置版本、检索模式、融合参数、候选数、返回数、模型标识和维度，不含地址和凭据 |
| `search(peer, { query, libraryId?, libraryIds?, detailed?, overrides?, signal? })` | `requestId`、`scope`、`results`、可选 `notice` 和按需返回的 `details` |

`listDocuments` 沿用库内文档列表的权限和排序，先按文件名筛选，再统计和分页。省略 `query` 或只输入空白时列出全部可见文件。关键词最多 1000 个字符，以空白分隔，文件名须包含所有关键词，忽略大小写和词序，`%` 和 `_` 按字面匹配。默认第 1 页，每页 20 条，可选 1 至 100 条，超出末页时返回末页。文件选择器可优先展示这些结果，再用同一库的 `search` 补充正文命中，按文档 `id` 去重，只显示文件名。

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
pnpm --filter dsh-plugin-ui-rag run check
pnpm --filter dsh-plugin-ui-rag run pack
```

候选归档位于 `.cache/packages/`。在目标 Web Profile 的插件管理器安装归档，也可使用官方 CLI 的 `dsh plugin --profile <名称> add <归档绝对路径>`，按 Profile 管理流程启用 Bundle。工作区导入使用执行服务，智能体工具使用会话归属及账号服务，删号归档使用账号生命周期服务。
