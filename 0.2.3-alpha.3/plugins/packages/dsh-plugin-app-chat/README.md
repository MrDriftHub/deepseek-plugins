# 普通对话

打开首页即可提问。在展开的侧栏中点击左上角品牌图标、名称或「聊天」行右侧的「新建对话」，即可创建无工作区会话。普通对话的各入口将可用的空会话 ID 交给服务端复核，按返回的 ID 打开。重复点击不会清空输入内容。即使已打开某个项目，也不会把该项目目录或草稿带入新对话。需要项目功能时，点击对应工作区行的「新建会话」。已有对话、深链接及其他面板按原导航打开。

普通对话和工作区对话都通过 `session/create` 请求创建或复用。服务端按账号、工作区及智能体预设核对空会话，普通对话不传工作区。若服务端返回其他会话 ID，客户端会刷新原候选的列表信息。

开启首页自动打开时，登录和刷新会等待 `uiWorkspace.homeReady` 通知上次选择已恢复、默认目录已准备好。没有可恢复的会话时进入普通对话。准备期间点击新建对话会等待账号和列表就绪，期间切换页面会取消这次请求。未提供该通知的官方宿主自行决定启动页，仍可手动新建普通对话。通知由 Web 镜像的 `workspace-startup.patch` 提供。

| 行为 | 普通对话 | 已选择工作区 |
| --- | --- | --- |
| 消息、模型、附件、预览和历史 | 使用平台原有组件及授权 | 保持原行为 |
| 输入框的「＋」和 `/` 菜单 | 文件、反馈、压缩、模型、下载日志 | 额外保留目标、计划和权限，启用时间线插件时还可打开任务树 |
| 侧栏 | 按工作区分组时，「聊天」组常驻，空组和收起时都能新建对话。平铺视图和搜索结果保持原样 | 归属对应项目 |
| 文件 | 当前账号 SSH 主目录下按日期和会话隔离 | 选定的项目目录 |
| 终端、命令执行、子 Agent、定时任务和项目管理 | 关闭 | 按已有权限 |
| 知识库等扩展 | 由各插件及其权限决定 | 由各插件及其权限决定 |

空白普通会话在原主视图中通过公开插槽挂载内置输入区，直接输入即可，不显示工作区选择器。当前版本的内置首页会在未选工作区时锁定输入，因此只为该状态调整标题和控件布局，保留原有直输方式，省略顶部工具栏和预设选择器。空白页通过公开的 `ordinary-chat.hero.frame` 和 `ordinary-chat.hero.brand.mark` 分别接入首页背景和标题图标。背景为根作用域的 hoc 槽，接收 `hero: true` 和 `children`。标题图标为根作用域的 single 槽，接收 `size`。两者沿用宿主首页的参数约定，仅在普通空白对话中声明。未启用品牌插件时仍能直接输入。首条消息发出后释放插槽，消息和文件预览均由内置组件呈现。普通会话的草稿和附件留在原会话。

普通对话在原生命令列表中移除 `goal`、`plan`、`permission` 及任务树入口 `timeline`，其他插件贡献的菜单项和 `@` 引用不受影响。配套账号插件从 `0.0.82` 起，在普通会话中也拒绝执行目标、计划和权限指令，任务树指令也不在普通会话的授权范围内。文件选择、模型选择和日志导出仍由客户端原有流程处理。

## 系统提示词

普通对话提供 `chat.prompt` 槽位。`dsh-plugin-app-prompt` 注册提示词提供者，负责「提示词 → 系统提示词」的编辑、保存和内容生成。创建会话与后续输入前按当前配置应用。插件屏蔽规则优先，未注册提供者时使用原有身份。提示词不授予工具或文件权限。

## 按插件包名屏蔽模型能力

首次启动时通过 `persistence.chat.policy` 以包内 `ordinary-chat-policy.json` 初始化空策略。调整策略时读取当前文档，修改 `value.disabledPlugins` 数组中的插件包名，并携带旧版本和新的唯一版本保存。策略对该服务的所有普通对话生效，工作区会话和插件全局启用状态不变。

| 默认屏蔽范围 | 插件包名，官方包可省略 `@deepseek-ai/` |
| --- | --- |
| 时间线、计划、待办和目标 | `dsh-timeline`、`dsh-plan-mode`、`dsh-tool-todo`、`dsh-tool-goal` |
| 工作流、团队任务、子智能体与协作控制 | `dsh-tool-workflow`、`dsh-tool-agent-team`、`dsh-tool-subagent`、`dsh-tool-subagent-control` |
| 后台作业、定时任务、命令和终端 | `dsh-tool-jobs`、`dsh-tool-schedule`、`dsh-tool-bash`、`dsh-tool-terminal`、`dsh-terminal-panel` |
| Harness 开发环境信息 | `dsh-harness-dev-context` |
| 推荐个性化页面 | `dsh-creation-recommendations` |
| 官方插件与连接器指南 | `dsh-plugin-recommendations` |

例如，要再屏蔽知识库，在现有数组末尾追加 `"dsh-plugin-app-rag"`。无需填提示词、上下文键、工具名或技能名。移除该项后，知识库仍按插件启用状态及账号权限决定是否可用。空数组只撤销额外屏蔽，原有目录、执行、账号权限和菜单限制继续生效。

普通对话默认隐藏 `personalized-pages` 和 `official-plugins`，保留 `office`。屏蔽同时作用于模型的技能目录、`skill` 工具加载、手动输入 `/技能名` 及原生技能菜单。只影响当前普通会话，不会卸载技能或关闭整个技能工具。用户主动输入的文字仍会按普通消息处理。

策略在普通对话创建、恢复和下次输入前读取。插件按会话屏蔽对应提示段和动态上下文，同时过滤工具列表并拦截调用。不会改写历史消息，也不会中断正在执行的调用。配置损坏、插件名未知或索引不兼容时记录警告，进程继续使用上次有效策略。启动时没有有效策略则暂停普通对话，修正后可重新发起。

随包 `plugin-capabilities.json` 覆盖本版本官方预设中的注册项以及数据库、知识库插件。新增或升级插件时，在管理机运行[索引采集器](scripts/capability-index/README.md)，可用 `--watch` 持续更新。生成的只读索引放在 `$DSH_HOME/storages/ui-chat/plugin-capabilities.json`，优先于包内索引。采集器只覆盖隔离环境中实际注册的提示段、上下文、工具、技能及其提供方，无法追踪绕过注册表直接写入的消息。不要手工维护索引。

## 文件位置

以北京时间划分日期。每个账号通过平台提供的 SSH 身份在 Linux 执行机使用 `~/.tmp/YYYY-MM-DD/session-<UUID>/`。创建或恢复会话时，由当前账号的会话 SSH 连接核验身份和私有目录，校验通过后才能绑定。新建目录权限为 `0700`。文件工具在当前会话的临时目录内工作，上传的附件按内容摘要直接保存在会话初始目录中，工具与预览读取同一份文件。跨日后，空闲会话在下一次输入时切换到当天目录，历史文件留在原路径。目录归属、权限或连接校验失败时停止操作，不回退到项目或 Web 服务进程的目录。

插件不自动清理临时目录，也不额外保存聊天记录。归档和历史沿用平台行为。卸载插件后停止新建和继续执行普通对话，账号平台仍保留原会话和文件。此时打开旧会话可能显示执行环境不可用。

## 安装与接口

在 DSH `0.2.3-alpha.3` 的中央 Web Profile 中使用配套的账号认证、账号工作区和工作区 SSH 基础包，按需安装 `dsh-plugin-app-chat`。`persistence.chat.policy` 对应的 KV 文档中 `value.autoOpen` 默认为 `true`，改为 `false` 可关闭首页自动打开，保留「新建对话」入口。

侧栏适配由公开的 `sidebar.session.action` 插槽挂载。侧栏展开时，通过 React Portal 把「新建对话」按钮放在「聊天」组标题右侧。没有普通会话时，在工作区列表末尾显示同样的组标题和按钮。首条普通会话出现后改用原生分组。侧栏收起时沿用原入口，文件夹、搜索和视图选项沿用内置行为。

当前版本的 `sidebar.brand.name` 和 `sidebar.brand.mark` 只提供品牌内容，宿主没有单独的品牌点击或分组标题槽位。插件在自己的侧栏范围内识别包含品牌槽的原生新会话按钮，点击时和气泡使用同一创建流程。按工作区分组时，通过 `data-sidebar-list-area` 中的空工作区键 `workspace:` 定位无工作区分组，挂载「聊天」组名，复用原列表、折叠和排序。主动新建成功后会展开已折叠的聊天组。真实工作区即使也叫「未分组」也不会被改名。此适配不创建虚拟工作区，不迁移会话。插件停用时移除按钮、组名和监听。

插件通过 `platform.ordinaryChat` 向账号平台提供目录准备、恢复、归属校验、会话工具限制和输入前的日期切换。账号平台校验主体，创建无工作区归属的原生会话。普通对话通过 `platform.accountFiles.ensurePrivateDirectory` 准备账号主目录下的 `.tmp/<日期>/<会话 ID>`，并验证返回路径与当前会话一致。插件只读取本账号的会话标识，不注册工作区、路由页面、知识库开关或预览器。客户端与服务端构建均检查依赖图，禁止引入本包以外的实现源码。

在版本目录的 `plugins/` 下运行 `pnpm --filter dsh-plugin-app-chat run check`、`pnpm --filter dsh-plugin-app-chat run build` 和 `pnpm --filter dsh-plugin-app-chat run pack`。

[会话视图菜单](src/client/navigation/ConversationViews.tsx) 通过 `conversation.session.header.views.actions` 装配，随聊天插件一起卸载。

## 目录与调用关系

- [客户端入口](src/client/index.tsx) 按权限和远程会话能力装配槽位，管理首次打开、会话切换、订阅和释放。[sessions.ts](src/client/sessions.ts) 读取本账号的会话状态，判断是否可复用空会话。
- [navigation](src/client/navigation/) 放侧栏新建动作、快捷键匹配、空会话首页和视图菜单。[ordinaryMenu.ts](src/client/ordinaryMenu.ts) 只处理当前输入框的命令筛选。
- [服务端入口](src/server/index.js) 登记权限、服务和状态路由，继续导出 `policy`。[session](src/server/session/) 校验归属、准备和切换会话目录，并执行工具限制。
- [policy](src/server/policy/) 由 `store.js` 读取和编译策略，`bind.js` 将策略与提示词绑定到 Agent，`skills.js` 屏蔽对应技能。[提示词槽位](src/server/prompt-slot.js) 只接收段落定义。
- [contracts](src/contracts/) 保留存储和提示词的公开类型。能力索引的采集工具仍在 [scripts/capability-index](scripts/capability-index/)。
