# Web 插件开发

从本版本目录进入 `plugins/` 即可使用同一份 pnpm 工作区。中央 Web 在 3080 提供浏览器界面和共享服务，每个账号的工作区文件与命令由其 SSH 执行环境处理。[部署步骤](../README.md)

## 按功能定位插件

| 插件源码和使用说明 | 负责的能力 | 分发 |
|---|---|---|
| [user-auth](packages/user-auth/README.md) | 注册登录、角色与功能权限、会话鉴权及原生交互接入 | PostgreSQL 预装 |
| [user-environment](packages/user-environment/README.md) | 会话与工作区归属、个人 Linux 身份、SSH 文件与执行环境 | PostgreSQL 预装 |
| [persistence-postgres](packages/persistence-postgres/README.md) | PostgreSQL 应用状态与会话持久化 | PostgreSQL 预装 |
| [fs-postgres](packages/fs-postgres/README.md) | PostgreSQL 文件与附件供应商 | PostgreSQL 预装 |
| [ui-model](packages/ui-model/README.md) | 全站模型配置及凭据管理、Web 模型设置表单 | PostgreSQL 预装 |
| [ui-plugin-manager](packages/ui-plugin-manager/README.md) | 中央插件清单与管理员安装、配置、启停入口 | PostgreSQL 预装 |
| [harness-patches](packages/harness-patches/README.md) | 浏览器运行兼容、样式回退、Web 桌面能力探测与 HTML 工作区图片预览 | PostgreSQL 预装 |
| [persistence-mongodb](packages/persistence-mongodb/README.md) | MongoDB 应用状态与会话持久化 | 基础候选 |
| [fs-mongodb](packages/fs-mongodb/README.md) | MongoDB GridFS 文件与附件供应商 | 基础候选 |
| [fs-s3](packages/fs-s3/README.md) | S3 兼容文件与附件供应商 | 基础候选 |
| [ui-brand](packages/ui-brand/README.md) | 方序主题，提供登录页、侧栏和对话首页外观及工作台明暗配色 | 基础候选 |
| [ui-chat](packages/ui-chat/README.md) | 在侧栏文件夹旁提供「新建对话」，沿用原生会话与预览，按账号、日期和会话隔离文件 | 可选 |
| [ui-data-management](packages/ui-data-management/README.md) | 归档和恢复个人会话，使用已安装后端支持的永久删除能力 | 可选 |
| [ui-rag](packages/ui-rag/README.md) | 公共和私有知识库、文档导入、带原文引用的混合检索 | 可选 |
| [ui-rag-eval](packages/ui-rag-eval/README.md) | 综合大屏、个人题集、批量生成、跨库测评、逐题对照与运行监测 | 可选 |
| [ui-skills](packages/ui-skills/README.md) | 技能目录、发布、账户内安装与加载 | 可选 |
| [tool_databases](packages/tool_databases/README.md) | PostgreSQL 连接、对象浏览、查询和图表 | 可选 |
| [chart-image](packages/chart-image/README.md) | 在中央 Host 渲染 PNG/SVG，将文件写入当前会话的工作区 | 可选 |
| [ui-trajectory](packages/ui-trajectory/README.md) | 会话轨迹页面、搜索与事件详情 | 可选 |
| [utils_prompt-enhancer](packages/utils_prompt-enhancer/README.md) | 输入框建议、草稿改写 | 可选 |

## 选择接口

先确定数据属于平台、账号还是会话，再选择操作接口。平台模型凭据和插件清单由中央服务持有。个人会话、工作区文件与附件分别通过对应的授权服务读写。服务端复核账号与目标资源归属。仅在交互层消费数据时，优先使用官方页面槽位和已有服务。

例如，HTML 图片补丁在 `sidebar.right.tab.document` 注册 HTML 渲染器，从当前文件地址提取会话及报告路径，将其作为 `workspaceFiles.readBytes` 的 `sessionId` 与 `baseFile` 读取相对路径。在同目录创建页面与图片即可测试。切换账号后用各自会话验证隔离。[补丁源码](packages/harness-patches/src/client/workspace-reader.ts)

## 构建、测试和打包

在本版本目录 `0.2.3-alpha.3/` 中运行下列命令。使用 Node.js 24.22.3（24.x）或 26.13.1 及以上，以及 pnpm 11.28.5，`--filter` 的参数取自目标包的 `package.json.name`。

```bash
pnpm --dir plugins install --frozen-lockfile
node plugins/scripts/check-versions.mjs
pnpm --dir plugins --filter dsh-plugin-harness-patches run check
pnpm --dir plugins --filter dsh-plugin-harness-patches run pack
node plugins/scripts/check-packages.mjs harness-patches
```

`pack` 构建客户端并写入 `plugins/.cache/packages/`。替换其他包时按其清单运行已有的构建和类型检查脚本，有本地测试文件时运行对应测试脚本。`version`、`package.json.version` 和归档内版本须一致。提示词插件本版的包名为 `dsh-plugin-utils_prompt-enhancer`。从使用旧包名的 RC 系列迁移的 Profile 应把旧包名 `dsh-plugin-prompt-enhancer` 替换为本版包名和归档。

## 验收和交付

1. 用干净的官方 Web Profile 安装候选归档，核对插件名、版本、激活状态和公开接口。在正常入口验证主要操作。涉及个人数据时用不同账号分别验证，最后重启并重新读取。
2. 协调中央 3080 的安装与重启。在 Safari 从实际工作区验证本次改动。补丁类功能还要单独停用再启用，观察官方行为和补丁行为。
3. 将验收通过的基础包放入版本目录的 `tgz/base/`，其他包放入 `tgz/`。每个包名保留一份当前归档。默认部署安装 Web Profile 清单中的归档，`ui-rag` 可单独安装。更新清单内的归档后，同步更新模板中对应的依赖路径，启动顺序由 `dsh.profile.bundles` 指定。[Web Profile 清单](../docker/profile/package.json)

## 可选插件交付包

| 可选插件 | 归档 |
| --- | --- |
| `chart-image` | [dsh-plugin-chart-image-0.2.3-alpha.3-1.0.5.tgz](../tgz/dsh-plugin-chart-image-0.2.3-alpha.3-1.0.5.tgz) |
| `utils_prompt-enhancer` | [dsh-plugin-utils_prompt-enhancer-0.2.3-alpha.3-0.2.26.tgz](../tgz/dsh-plugin-utils_prompt-enhancer-0.2.3-alpha.3-0.2.26.tgz) |
| `tool_databases` | [dsh-plugin-tool_databases-0.2.3-alpha.3-0.8.38.tgz](../tgz/dsh-plugin-tool_databases-0.2.3-alpha.3-0.8.38.tgz) |
| `ui-chat` | [dsh-plugin-ui-chat-0.2.3-alpha.3-0.2.1.tgz](../tgz/dsh-plugin-ui-chat-0.2.3-alpha.3-0.2.1.tgz) |
| `ui-data-management` | [dsh-plugin-ui-data-management-0.2.3-alpha.3-0.1.4.tgz](../tgz/dsh-plugin-ui-data-management-0.2.3-alpha.3-0.1.4.tgz) |
| `ui-rag` | [dsh-plugin-ui-rag-0.2.3-alpha.3-0.1.42.tgz](../tgz/dsh-plugin-ui-rag-0.2.3-alpha.3-0.1.42.tgz) |
| `ui-rag-eval` | [dsh-plugin-ui-rag-eval-0.2.3-alpha.3-0.1.12.tgz](../tgz/dsh-plugin-ui-rag-eval-0.2.3-alpha.3-0.1.12.tgz) |
| `ui-skills` | [dsh-plugin-ui-skills-0.2.3-alpha.3-0.0.33.tgz](../tgz/dsh-plugin-ui-skills-0.2.3-alpha.3-0.0.33.tgz) |
| `ui-trajectory` | [dsh-plugin-ui-trajectory-0.2.3-alpha.3-0.1.9.tgz](../tgz/dsh-plugin-ui-trajectory-0.2.3-alpha.3-0.1.9.tgz) |
