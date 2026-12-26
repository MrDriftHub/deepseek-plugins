# 普通对话的插件注册索引

适用于 DSH `0.2.2-rc.3`。管理员只维护 [普通对话策略](../../ordinary-chat-policy.json) 里的 `disabledPlugins`。索引由独立采集器生成，Web 进程只读取 JSON。无需给 Web 进程授予 Docker 权限。

## 部署时自动更新

在有 Node.js、Docker 和同版本本地镜像的管理机上，从本版的 `plugins/` 执行。以下命令使用 Docker 部署导出的 Web Profile，读取随包默认策略。自定义策略保存在 PostgreSQL，采集时应把 `--policy` 指向该策略的 `value` 对象导出的 JSON 文件。采集器不会读取站点数据库。

```sh
volumes="$HOME/docker-data/deepseek-harness/volumes"
node packages/dsh-plugin-app-chat/scripts/capability-index/run.mjs \
  --profile "$volumes" \
  --policy packages/dsh-plugin-app-chat/ordinary-chat-policy.json \
  --output "$volumes/conf/plugin-capabilities.json" \
  --watch
```

Docker 入口将该文件映射到 `$DSH_HOME/storages/ui-chat/plugin-capabilities.json`。确保 Web 服务账号可读取它。原生 Profile 则使用 `$DSH_HOME/profiles/web` 和上述索引路径。

省略 `--watch` 即单次采集，也可在插件安装和升级后运行。持续模式每五秒检查策略、Web Profile 的包清单及所选扩展的安装版本。首次运行和发生变化时才启动一次性容器。异常时保留原文件并退避重试，最长间隔一分钟。新插件首次加入策略时，需要等待采集成功。普通会话在下一次输入时使用有效的新索引。守护进程须另行启动，安装 `dsh-plugin-app-chat` 不会自动启动它。

默认采集官方基础、Web 和实验终端 Bundle。对 Profile 中已启用的第三方 Bundle，策略里填写包名就会自动选取。可用 `--image` 指定同版本的本地镜像。

- `--bundle 包名` 强制采集指定包并验证它有注册项。
- `--preload 包名` 只在 Profile 启用该包时加载它，允许它仅提供依赖服务。可重复传入。比如知识库测评需要知识库提供的检索服务，管理机启动采集器时可加 `--preload dsh-plugin-app-rag`。策略里只写 `dsh-plugin-app-rag-evaluation` 就能单独屏蔽测评工具。预加载不会启用或屏蔽 Web 端的插件。
- `--postgres-image 本地镜像` 与 `--preload dsh-plugin-core-postgres` 配合使用。仅在所选 Web Profile 已启用持久化包时运行。采集数据库、知识库等依赖持久化服务的插件时，应在单次或持续采集命令中同时传入这两个参数。
- 对于注册在其他 Bundle 内的子插件，使用 `--preload` 加载其父 Bundle，策略填实际注册条目的包名。

## 生成随包索引

准备本地 PostgreSQL 15 镜像，使用已安装并启用 PostgreSQL、数据库和知识库插件的 Web Profile。在 `plugins/` 执行以下命令，再按 [普通对话说明](../../README.md) 构建交付包。

```sh
node packages/dsh-plugin-app-chat/scripts/capability-index/run.mjs \
  --profile "$HOME/docker-data/deepseek-harness/volumes" \
  --postgres-image postgres:15-extensions --preload dsh-plugin-core-postgres \
  --bundle dsh-plugin-tool-database --bundle dsh-plugin-app-rag \
  --policy packages/dsh-plugin-app-chat/ordinary-chat-policy.json \
  --output packages/dsh-plugin-app-chat/plugin-capabilities.json
```

## 技能来源

索引 v2 的 `skills` 保存直接注册和隔离目录中可见的技能名，`skillProviders` 保存提供方标识。采集时只查询目录，不调用技能加载接口。普通会话按当前目录重新匹配已屏蔽的提供方，覆盖采集后才出现的技能。在当前 Agent 作用域内将对应技能标为模型和用户均不可调用。工作区使用原来的目录。

第三方插件新增的技能需要 v2 索引。运行策略里只填包名。例如，若仅需屏蔽 Office 技能，可在 `disabledPlugins` 中加入 `dsh-skill-office`，保留通用的 `dsh-tool-skill`。

## 采集边界

- 采集器读取 Profile 的 `package.json`。需要额外 Bundle 时只读挂载其所在的 `node_modules`，仅采集可信安装包。容器无外网，使用独立的临时 Profile 和空账号服务，不传入生产配置、凭据或会话。只在这个一次性进程中通过 Cordis 补丁加载官方公开服务类的派生类。禁止将采集补丁装进运行中的 Web Profile。
- 显式指定 PostgreSQL 镜像时，每轮采集启动一个禁止外网访问的临时数据库。数据库使用内存文件系统和随机密码，采集器与它共享隔离的网络命名空间，通过回环地址连接。初始 `dsh` schema 为空，表结构由持久化插件初始化。采集进程使用本轮生成的密钥。采集成功或失败后销毁临时数据库。未指定该参数时不创建数据库。
- 按注册时的 Cordis 条目名称归属到包，合并同包子路径。记录已激活条目的 `systemPrompt.section`、`systemPrompt.context`、`tools.register`、`skills.register` 的技能及 `skills.registerProvider` 的提供方。索引包含版本、插件名和标识符，不保存正文或用户内容。通过临时文件原子替换，权限为 `0600`。
- 只覆盖隔离环境启动时实际注册的内容。依赖登录、私有服务或运行时条件的延迟注册可能缺失。绕过注册表直接写入消息、历史、事件回调或前端菜单的内容不在范围内。技能目录以注册表选出的条目为准。不同插件复用同一提供方标识或直接注册同名技能时，公开目录可能无法区分其来源。索引不替代授权控制。
- 策略所列插件没有有效注册项、引擎版本不同或采集失败时，不发布新索引。检查安装版本、依赖和包名后重试。修改同版本插件的内容而没有更新包清单时，手动执行一次采集。
