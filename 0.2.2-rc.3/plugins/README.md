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
| [harness-patches](packages/harness-patches/README.md) | 浏览器兼容、样式回退、Web 桌面能力探测和 HTML 预览中的相对路径图片 | PostgreSQL 预装 |
| [persistence-mongodb](packages/persistence-mongodb/README.md) | MongoDB 应用状态与会话持久化 | 基础候选 |
| [fs-mongodb](packages/fs-mongodb/README.md) | MongoDB GridFS 文件与附件供应商 | 基础候选 |
| [fs-s3](packages/fs-s3/README.md) | S3 兼容文件与附件供应商 | 基础候选 |
| [ui-brand](packages/ui-brand/README.md) | 侧栏与新会话首页品牌 | 基础候选 |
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

## 复用 Web 组件

先查本版本已安装的 `@deepseek-ai/dsh-client-ui-primitives` 的公开导出和类型，再确认 Web 宿主能加载该模块。通过包名导入组件、图标和提示，使用官方主题变量。不要从 Harness 源码、别的自研插件或项目级共享目录引入实现。只有宿主缺少相应能力时才在所属插件内补充。

页面操作结果使用官方 `Toast`。每次显示递增 `key`，通过 `onDone` 清理状态。成功传 `tone="success"`，其他状态传对应的官方图标。测试同一消息连续触发、消失时机和操作按钮。原生 `dialog.showModal()` 会盖住挂在 `body` 的提示，校验失败时应在弹窗内显示原因并保留表单。独立登录页在宿主启动前用本页的无障碍状态区域反馈。

## 脚本放在哪里

| 目录 | 职责 |
| --- | --- |
| [scripts/build/](scripts/build/) | 编译 Web 客户端，使用当前 pnpm 执行工作区命令 |
| [scripts/check/](scripts/check/) | 校验版本和归档，检查插件间依赖及包内文件 |
| `packages/<插件目录>/scripts/` | 仅服务所属插件，如数据库提供方选择 |

旧开发数据迁移按[项目约定](../../AGENTS.md#开发阶段的数据处理)临时处理。

## 构建、测试和打包

在本版本目录 `0.2.2-rc.3/` 中运行下列命令。使用 Node.js 24.9 或以上和 pnpm 11，`--filter` 的参数取自目标包的 `package.json.name`。构建知识库插件需使用 Node.js 24.22.3 及以上的 24.x，或 26.13.1 及以上版本。

```bash
pnpm --dir plugins install --frozen-lockfile
pnpm --dir plugins run check:versions
pnpm --dir plugins --filter dsh-plugin-harness-patches run check
pnpm --dir plugins --filter dsh-plugin-harness-patches run test
pnpm --dir plugins --filter dsh-plugin-harness-patches run pack
pnpm --dir plugins run check:packages --built harness-patches
```

检查刚构建的包时传 `--built`，只读取 `plugins/.cache/packages/`。省略该选项会先查 `tgz/` 和 `tgz/base/`，找不到同名交付包时再查缓存。检查命令接收插件目录名，省略目录名可检查全部包。

替换其他包时按其清单运行已有的构建、类型检查和测试脚本。`version`、`package.json.version` 和归档内版本须一致。提示词增强的源码目录为 `packages/utils_prompt-enhancer/`，本版安装包名为 `dsh-plugin-prompt-enhancer`，设置使用 `prompt-enhancer` 标识。

## 验收和交付

1. 用干净的官方 Web Profile 安装候选归档，核对插件名、版本、激活状态和公开接口。在正常入口验证主要操作。涉及个人数据时用不同账号分别验证，最后重启并重新读取。
2. 协调中央 3080 的安装与重启。在 Safari 从实际工作区验证本次改动。补丁类功能还要单独停用再启用，观察官方行为和补丁行为。
3. 将验收通过的基础包放入版本目录的 `tgz/base/`，其他包放入 `tgz/`。每个包名保留一份当前归档。默认部署安装 Web Profile 清单中的归档，`ui-rag` 可单独安装。更新清单内的归档后，同步更新模板中对应的依赖路径，启动顺序由 `dsh.profile.bundles` 指定。[Web Profile 清单](../docker/profile/package.json)

## 可选插件交付包

| 可选插件 | 归档 |
| --- | --- |
| `chart-image` | [dsh-plugin-chart-image-0.2.2-rc.3-1.0.6.tgz](../tgz/dsh-plugin-chart-image-0.2.2-rc.3-1.0.6.tgz) |
| `prompt-enhancer` | [dsh-plugin-prompt-enhancer-0.2.2-rc.3-0.2.28.tgz](../tgz/dsh-plugin-prompt-enhancer-0.2.2-rc.3-0.2.28.tgz) |
| `tool_databases` | [dsh-plugin-tool_databases-0.2.2-rc.3-0.8.39.tgz](../tgz/dsh-plugin-tool_databases-0.2.2-rc.3-0.8.39.tgz) |
| `ui-data-management` | [dsh-plugin-ui-data-management-0.2.2-rc.3-0.1.6.tgz](../tgz/dsh-plugin-ui-data-management-0.2.2-rc.3-0.1.6.tgz) |
| `ui-rag` | [dsh-plugin-ui-rag-0.2.2-rc.3-0.1.50.tgz](../tgz/dsh-plugin-ui-rag-0.2.2-rc.3-0.1.50.tgz) |
| `ui-rag-eval` | [dsh-plugin-ui-rag-eval-0.2.2-rc.3-0.1.16.tgz](../tgz/dsh-plugin-ui-rag-eval-0.2.2-rc.3-0.1.16.tgz) |
| `ui-skills` | [dsh-plugin-ui-skills-0.2.2-rc.3-0.0.35.tgz](../tgz/dsh-plugin-ui-skills-0.2.2-rc.3-0.0.35.tgz) |
| `ui-trajectory` | [dsh-plugin-ui-trajectory-0.2.2-rc.3-0.1.10.tgz](../tgz/dsh-plugin-ui-trajectory-0.2.2-rc.3-0.1.10.tgz) |
