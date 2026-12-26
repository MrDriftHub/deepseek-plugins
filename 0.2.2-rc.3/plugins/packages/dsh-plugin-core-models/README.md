# 模型管理

模型设置采用本插件的界面与官方适配器的 schemastery `Config`。表单保留配置草稿，提交前通过官方模型适配器验证路由与凭据。模型配置全站共用。

原生连接统一校验管理请求的来源和登录状态。插件通过 `persistence.models` 保存全站供应商配置、凭据引用及密钥，使用官方 `ctx.llm` 发布已经验证的供应商。插件自动禁用原版 `ui-settings-models`、`llm-deepseek` 与 `llm-pi-ai` 行，由本插件接管对应的配置和路由。

获授 `models.manage` 的账号可从左侧栏进入「模型」并维护全站配置。同源 `/system/api/models/v1` 根据原生 Connection 会话逐次校验模型页权限，配置版本用于检查并发保存。列表和常规详情仅返回脱敏配置与凭据状态。页面授权可替换密钥。仅原有平台配置读写管理员可以点击眼睛，按供应商和配置版本向服务端单独请求查看已保存的密钥，服务端在解密前后复核账号和读写权限。切换供应商、隐藏页面或 30 秒后自动收起，查看结果不写入草稿。提交成功后，新模型调用立即使用新配置，已经准备或正在执行的调用沿用原配置。

表单可通过 `configuration-form` 复用。模型使用者消费中央原版 `ctx.llm` 发布的模型目录，管理员配置操作由本插件的 `globalModelSettings` 提供。个人 SSH 环境只执行该账号的工作区操作。

## 模型列表

列表展示模型名称、供应商、地址、上下文窗口、最大输出和操作。可按模型名称、供应商、地址或模型 ID 搜索，ID 仅在编辑时展示。右上角「创建」选择供应商并填写模型。已有记录在最后一列「⋯」选择「编辑」或「删除」。表单只显示目标模型，密钥和 API 地址等供应商设置由该供应商的模型共用。

删除按供应商和模型 ID 定位，确认后立即对全站生效。保留供应商、密钥、历史会话和 Ollama 本机文件。已开始的调用可继续，使用被删模型的会话需另选模型。删除最后一项后，该供应商停止发布模型，重新创建并保存后恢复。

## 开发入口

| 职责 | 源码 |
| --- | --- |
| 页面注册与授权 | [侧栏和主面板](src/client/index.ts)、[权限状态](src/client/state/permission.ts) |
| 浏览和操作 | [模型页](src/client/pages/ModelsPage.tsx)、[列表](src/client/components/ModelsTable.tsx)、[创建和编辑](src/client/dialogs/ModelEditorDialog.tsx) |
| 配置表单 | [表单挂载](src/client/forms/configuration-form.tsx)、[供应商](src/client/forms/provider/)、[模型参数](src/client/forms/model/) |
| 通信与存储 | [浏览器请求](src/client/api/models-api.ts)、[契约](src/contracts/)、[鉴权和接口](src/server/native-model-api.ts) |
| 服务端 | [装配](src/server/index.ts)、[提交与并发控制](src/server/global-model-settings.ts)、[配置校验](src/server/configuration/)、[模型目录](src/server/catalog/)、[发布](src/server/native-models.ts) |

## 本地 Ollama

在「模型 → 创建」中选择 Ollama。本机运行时默认连接 `http://127.0.0.1:11434`，Docker 中默认连接 `http://host.docker.internal:11434`。API 地址应从中央 Web 服务可达。本地服务无需填写密钥。

打开供应商或修改地址后，服务端通过 `/api/tags` 和 `/api/show` 读取已安装的对话模型。从模型 ID 下拉菜单选择要发布的模型，保存后加入全站列表。仅查看供应商不会写入配置。

工具调用和思考随模型能力自动设置。上下文窗口优先读取 Modelfile 的 `num_ctx`，其次取模型元数据中的窗口，未知时按 4096 处理。手动填写的窗口用于 Harness 上下文预算，Ollama 的实际运行窗口仍由服务端控制。生成使用现有官方 pi-ai 适配器的 OpenAI 兼容接口。保存前核验模型及其能力，不触发本地生成。

原生配置使用官方适配器直接执行。当前集成测试使用本地模拟的 OpenAI Chat Completions 验证保存、换 Key、失败回滚与重开数据库回读。

## 存储契约

通过 [`persistence.models`](src/contracts/persistence.ts) 使用受限的 KV 单元。`dsh_global_models` 第 2 版保存全局模型配置与凭据引用。模型插件使用 AES-256-GCM 加密 API 密钥并写入 `encryptedCredentials`，从部署环境读取 `DSH_MODELS_ENCRYPTION_KEY`。恢复数据库时须配套恢复该密钥。丢失后无法解密原凭据。

## 安全审计

模型管理接口通过可选的 `monitoring.events` 服务记录配置读取、模型列表、能力描述、模型发现、连通性测试、保存和删除。配置变更保留版本匹配的旧值和提交后新值，包括供应商、协议、模型标识及容量等字段。端点仅保留协议、主机和端口。模型发现保留公开列表，连通性测试保留就绪状态或错误码。查看密钥仅记录供应商及查看结果，不记录密钥值。

审计投影排除请求头、凭据、密钥引用、地址路径及查询参数，不直接序列化适配器配置、异常对象或请求体。后台模型推理由监控中心统一观察，管理接口不重复记录。缺少审计服务不影响权限和配置校验。
