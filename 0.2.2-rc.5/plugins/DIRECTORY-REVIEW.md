# DSH 0.2.2-rc.5 插件目录与适配

本版使用 [Dockerfile](../docker/dsh/Dockerfile) 固定的官方提交。自研插件按 [默认安装清单](../docker/dsh/plugin) 排序。包版本由宿主版本和插件自身版本组成。构建端使用官方 CLI 安装，Web 启动时读取配套的清单与依赖目录。

| 插件 | 插件版本后缀 |
| --- | --- |
| [dsh-plugin-core-postgres](packages/dsh-plugin-core-postgres/README.md) | `0.0.47` |
| [dsh-plugin-core-models](packages/dsh-plugin-core-models/README.md) | `0.0.62` |
| [dsh-plugin-core-authentication](packages/dsh-plugin-core-authentication/README.md) | `0.0.14` |
| [dsh-plugin-core-gateway](packages/dsh-plugin-core-gateway/README.md) | `0.0.8` |
| [dsh-plugin-core-identity](packages/dsh-plugin-core-identity/README.md) | `0.0.9` |
| [dsh-plugin-core-access](packages/dsh-plugin-core-access/README.md) | `0.0.12` |
| [dsh-plugin-core-workspace](packages/dsh-plugin-core-workspace/README.md) | `0.1.13` |
| [dsh-plugin-core-workspace-ssh](packages/dsh-plugin-core-workspace-ssh/README.md) | `0.1.11` |
| [dsh-plugin-app-skills](packages/dsh-plugin-app-skills/README.md) | `0.0.46` |
| [dsh-plugin-tool-chart](packages/dsh-plugin-tool-chart/README.md) | `1.0.10` |
| [dsh-plugin-tool-database](packages/dsh-plugin-tool-database/README.md) | `0.8.54` |
| [dsh-plugin-app-session-archive](packages/dsh-plugin-app-session-archive/README.md) | `0.1.12` |
| [dsh-plugin-compat-harness](packages/dsh-plugin-compat-harness/README.md) | `0.0.20` |
| [dsh-plugin-theme-yujun](packages/dsh-plugin-theme-yujun/README.md) | `0.0.9` |
| [dsh-plugin-app-memory](packages/dsh-plugin-app-memory/README.md) | `0.6.0` |
| [dsh-plugin-app-chat](packages/dsh-plugin-app-chat/README.md) | `0.2.26` |
| [dsh-plugin-app-rag](packages/dsh-plugin-app-rag/README.md) | `0.1.73` |
| [dsh-plugin-app-rag-evaluation](packages/dsh-plugin-app-rag-evaluation/README.md) | `0.1.28` |
| [dsh-plugin-system-monitoring](packages/dsh-plugin-system-monitoring/README.md) | `0.1.43` |
| [dsh-plugin-core-user](packages/dsh-plugin-core-user/README.md) | `0.0.9` |
| [dsh-plugin-app-prompt](packages/dsh-plugin-app-prompt/README.md) | `0.2.36` |

## 宿主接口

- **账号隔离**　网关在 WebServer 注册路由时校验身份，再向业务处理器传递已认证的连接身份。会话、附件与命令还要检查账号归属。
- **执行环境**　工作区和终端使用 SSH。PTC 编排通过本版的工具执行器运行。Office 对应工具是 `office_render`、`office_convert` 和 `office_recalculate`。转换与重算的文件保存在发起账号的 SSH 工作区。
- **模型与提示词**　模型管理使用本版官方 API Key 适配器。系统提示词根据当前 Agent 的会话判断工作区和工具授权。
- **客户端**　使用 RC 的槽位入口和侧栏标签页接口。兼容插件按本版发布文件的指纹生成 Chromium 92 入口、终端、PDF 资源和 Excel 预览样式。

从旧版部署切换时，先核查 PostgreSQL、SSH 账号和文件存储。旧版 MongoDB、对象存储和数据库附件需要单独规划迁移。镜像和插件更新不会搬迁这些数据。
