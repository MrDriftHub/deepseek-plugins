# UI Model（模型管理）

模型设置采用本插件的界面与官方适配器的 schemastery `Config`。表单保留配置草稿，提交前通过官方模型适配器验证路由与凭据。模型配置全站共用。

原生 Profile 选择 PostgreSQL 或 MongoDB，设置 `DSH_PERSISTENCE_BACKEND` 为 `postgres` 或 `mongodb`，并将 `DSH_AUTH_PUBLIC_ORIGIN` 设置为产品页面的公开源。bundle 使用中央数据库中的 `dsh_global_models` 保存供应商配置、凭据引用及密钥，使用官方 `ctx.llm` 发布已经验证的供应商。手写 Profile 时，设置插件的 `backend` 和 `managementOrigin`，并禁用原版 `ui-settings-models`、`llm-deepseek` 与 `llm-pi-ai` 行，由本插件接管对应的配置和路由。

管理员通过设置槽位管理模型。同源 `/system/api/models/v1` 根据原生 Connection 会话逐次校验管理员权限，配置版本用于检查并发保存。浏览器响应只返回脱敏配置与凭据状态。提交成功后，新模型调用立即使用新配置，已经准备或正在执行的调用沿用原配置。

表单可通过 `configuration-form` 复用。模型使用者消费中央原版 `ctx.llm` 发布的模型目录，管理员配置操作由本插件的 `globalModelSettings` 提供。个人 SSH 环境只执行该账号的工作区操作。

首次打开默认显示 `deepseek-official`。保存后优先显示上次选择的供应商。可添加多个已适配的供应商与兼容网关。

原生配置使用官方适配器直接执行。当前集成测试使用本地模拟的 OpenAI Chat Completions 验证保存、换 Key、失败回滚与重开数据库回读。
