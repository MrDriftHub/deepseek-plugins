# 独立轨迹

从侧栏「更多」打开「轨迹跟踪」，默认查看最近打开的会话。企业 Profile 的管理员和独立 Profile 的原生 owner 可以打开该页面。尚未打开会话时显示空态。

本包替换官方 `ui-trajectory`，保留其官方文件。轨迹正文、事件装配、历史分页、搜索、筛选、时间轴、token 和耗时统计、详情、代码与 JSON、图片附件及实时工具结果基于官方实现复制维护。独立页面没有输入框，返回对话使用官方会话导航；草稿、上传、Agent 运行和权限仍由原服务负责。

## 构建与安装

适配官方 DSH `0.2.2-rc.3`。企业 Web 在中央插件管理中上传当前构建包。独立部署通过官方插件安装流程使用同一包。所需字体、分块和第三方许可包含在包内。

可从工作空间根目录运行以下开发命令。

```powershell
.\plugins\dev.ps1 -Action build -Plugin ui-trajectory
.\plugins\dev.ps1 -Action check -Plugin ui-trajectory
.\plugins\dev.ps1 -Action test -Plugin ui-trajectory
.\plugins\dev.ps1 -Action pack -Plugin ui-trajectory
```

构建与测试只使用 `plugins` 工作区的官方 npm 依赖。`typescript` 编译 Host/Client，`rolldown` 生成 CJS loader 客户端和语法分块，`lightningcss` 内联 CSS Modules，`vitest` 与 `jsdom` 跑回归。`pack` 把候选归档写入 `plugins/.cache/packages`，验证后的归档放入 `plugins/tgz`。企业 Web 更新通过同一个中央管理入口进行。

## 启停与配置

扩展包补丁停用同一 profile 中的 `ui-trajectory` 行并插入 `workspace-trajectory`。企业 Web 通过中央管理入口启停扩展，由网关发布独立轨迹界面。独立部署回退时移除整个扩展包，让补丁退出组合。单独停用 `workspace-trajectory` 插件行会保留同一补丁中的官方轨迹停用设置。

`workspace-trajectory.config.maxResultsPerSession` 默认保留每个实时会话的 1000 个工具结果。中央插件观察原生 Session 工具结果，历史页使用已记录的会话事件与附件。

## 功能授权与可见性

- 原生 `remoteAccess` 快照中的 `toolResults/availability` 授权控制「更多」菜单项与主页面注册。企业账号由中央管理员策略授权。独立 Profile 使用官方 owner 权限。撤销授权会移除入口、关闭页面并释放会话引用。
- `session/events`、`session/follow` 和 `toolResults/watch` 按实际会话授权。企业管理员只能读取自己有权读取的会话轨迹。图片沿用官方会话附件授权。

## 状态与附件

最近会话只存在本客户端插件实例的内存中，来源是公开 `sessions.list` 的 `retainedBy.mainView` 引用状态，不按数据库更新时间猜测，不写入服务端设置、会话日志或共享的最近会话。页面激活时获取独立 `workspaceTrajectory` 引用，离开、切换会话、权限撤销或卸载时释放；不接管会话的主引用。

页面通过标准 `SessionProvider` 绑定 `workspace.trajectory.view`。原附件插件继续向 `conversation.trajectory.images` 注册，并沿用公共 `conversation.images.content` Factory 和授权图片加载器；对话图片、输入附件和文件处理不由本包重写。页面保留标题、返回入口、加载与错误反馈，适配宿主主题和侧栏收起后的窗口控件避让。

## 验证

`pnpm --filter dsh-plugin-ui-trajectory test` 覆盖会话事件、分页、布局、搜索、筛选、实时工具结果、原生授权控制的菜单和页面、撤权释放与分发归档。组件测试使用固定输入和 Remote 替身。

## 已知限制与后续工作

完整 Web Client 组合测试确认：停用内置轨迹并挂载本包后，默认有效会话视图只剩 `chat`；官方头部按 `tabs.length > 1` 控制整条标签栏，标签和其中的三个点会自动消失。旧 `view=trajectory` 由官方选择逻辑回退为 Chat，标题、其他头部操作和草稿保留。因此本包不修改或替换头部，也不增加隐藏标签的 CSS 或 DOM 处理；`entry-customization` 保留，侧栏安装、上传和创建等菜单仍然可用。

若目标 profile 额外启用了其他会话视图，官方标签栏会继续显示，需先核对具体注册来源。当前源码中实验性的 `@deepseek-ai/dsh-experimental-client-ui-stats` 注册 `stats` 视图；本包不擅自停用其他功能来隐藏标签。会话中的工具轨迹跳转依赖原 `conversation.view` 入口，独立页阶段需通过侧栏打开轨迹。目标实例尚未安装本包，真实主题、窗口布局与运行会话的视觉验收仍需用户启动服务后完成。

升级官方版本时须按 [UPSTREAM.md](UPSTREAM.md) 比较复制基线并重放本地改动，复核公开会话、槽位、权限与 Remote 接口。只改版本号或补丁成功不能证明兼容。

## Model Experience

本包只读取并展示已有事件与实时结果；不新增模型工具、提示词、模型调用或会话事件，不改变 token、KV 缓存和 Agent 执行行为。
