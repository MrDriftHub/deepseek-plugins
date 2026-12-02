# DSH 多插件开发工作区

`plugins` 是自研插件的 pnpm 工作区，负责独立开发、构建、测试和打包。当前重整以原版 DSH 的公开扩展点与官方 Profile 为验收入口。完整交付范围和先后顺序见 [需求功能清单](../openwiki/project/requirements.md#当前重整顺序)。

## 当前能力

| 包 | 职责 |
|---|---|
| [ui-brand](packages/ui-brand/README.md) | 方序侧栏标识和空白会话首页问候语 |
| user-auth | 注册、登录、授权状态、管理员用户管理和设置内的账号操作 |
| user-environment | 个人 Linux 身份、工作区归属、会话的 SSH 执行范围，以及按会话归属投递的审批 |
| persistence-postgres / persistence-mongodb | 中央数据、工作区元数据和会话事件 |
| fs-postgres / fs-mongodb / fs-s3 | 中央聊天附件和文件存储适配 |
| ui-model | 可复用的模型管理界面与全局模型配置（替代官方 Models 页） |
| ui-plugin-manager | 中央插件清单、安装、启停和升级 |
| ui-trajectory | 默认工作台轨迹界面，替换官方旧轨迹UI |
| ui-skills | 技能发布、预览、安装和运行时加载 |
| ui-data-management | 归档和恢复个人会话，在已启用删除能力的 PostgreSQL Profile 永久删除已归档会话 |
| tool_databases | 管理 PostgreSQL 连接、浏览数据库对象和查询数据 |
| [chart-image](packages/chart-image/README.md) | 生成 PNG 或 SVG 图表并保存到当前会话的工作区 |
| utils_prompt-enhancer | 输入框悬停按上下文生成建议问题，按 Tab 把草稿改写为更清晰的提示词 |

中央服务统一加载企业插件、管理模型和数据库。个人 Linux 账号保存工作区文件，按其会话归属执行 SSH 操作。Harness 与插件、插件与插件之间使用有版本和作用域的公开状态契约。 [插件开发规则](../openwiki/project/plugin-development-rules.md#2-harness-与插件独立协作只通过公开状态)

以各包的`version`和已验证分发清单为准，文档不复制具体小版本。每个包必须有纯文本version，与package.json.version一致，格式为完整DSH版本加插件三段版本。已冻结归档不可同版本覆盖；接口或输出变化应升小版本。构建输出和缓存不登记到修改台账。

## 目录与命令

```text
plugins/
  packages/<插件>/        独立插件或公开SDK
  scripts/                共用开发工具
  tgz/                    每个插件的最终交付包
    base/                 基础插件的最终交付包
  .cache/packages/        暂存构建归档
  pnpm-lock.yaml          唯一工作区依赖锁
```

从工作空间根目录运行：

```powershell
.\plugins\dev.ps1 -Action install
.\plugins\dev.ps1 -Action build -Plugin persistence-postgres
.\plugins\dev.ps1 -Action check
.\plugins\dev.ps1 -Action test
.\plugins\dev.ps1 -Action pack
```

共享依赖安装、公共构建、插件安装和服务启停由主服务协调方排队。记录各包版本、摘要、验收步骤和真实运行结果。隔离测试使用短生命周期的 Profile、数据库资源和测试服务，结束后回收。交付验收核对实际装入的归档、权限和功能。

## 配置方式

插件用官方 `Config` 和 Profile 中的 Cordis patch 声明配置，通过官方设置能力或插件自有配置入口保存并应用。企业 Profile 显式加载账号认证、工作区控制器和 SSH 执行组件。首登创建所需的 SSH 配置见 [用户环境](packages/user-environment/README.md#中央-agent-的-ssh-执行作用域)。

自研插件的操作反馈统一使用视口顶部居中的 Toast。各插件在构建时嵌入 [公共样式](shared/client/toast.css)，继续独立安装。Toast 显示时保留当前页面、弹窗和表单内容。

## 分发和数据

基础包在 `tgz/base` 交付，其余插件在 `tgz` 交付。按包内的 `package.json` 核对名称、版本及唯一归档。源码、构建结果和官方 Profile 实际安装结果逐一对应。旧实现和历史验证记录见 [需求功能清单](../openwiki/project/requirements.md#旧版交付顺序与验收记录)。

真实连接信息由服务端配置和凭据提供方保存。开发与验收使用当前官方基线、当前插件版本和空白测试数据。 [全新项目开发基线](../openwiki/project/plugin-development-rules.md#全新项目开发基线)
