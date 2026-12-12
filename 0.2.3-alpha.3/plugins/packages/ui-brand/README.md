# 方序 · 朱印山水

面向 DSH `0.2.3-alpha.3` 的可选 Web 主题。品牌资源、名称、登录外观和工作台配色归主题包管理。账号、工作区、会话、模型和用户设置由各自的插件管理。

## 公开接口

| 展示位置 | 接入方式 |
|---|---|
| 登录、注册、账号和准备页 | 通过 `user-auth/brand`、`user-auth/background`、`user-auth/palette` 和 `user-auth/visual` 提供应用名及图标、页面底色、控件配色和右栏山水。卡片布局及所有操作仍由账号插件维护。 |
| 侧栏 | `sidebar.brand.mark` 与 `sidebar.brand.name` 分别提供朱印和名称。 |
| 对话首页 | `conversation.hero.brand.mark` 提供朱印。`conversation.hero.frame` 在主会话空白时绘制山景，原样传递子内容。 |
| 明暗配色 | `theme.overrideTokens` 注册一层可撤销的颜色。 |
| Web 初始文档和安装图标 | `webServer.tapIndex` 配置初始标题、图标和清单。八个公开资源使用固定路径、同源策略和 ETag。 |

本版本保留宿主标题、预览标记、输入框、生成状态、设置说明和启动画面。工作台启动后的页签标题由宿主构建参数 `DSH_CLIENT_TITLE` 控制。模型及日志上传说明继续使用真实名称。未改写宿主组件、客户端 DOM 或其他插件的翻译。

`appearance.json` 中可另设 `providers` 数组，主题将通过 `user-auth/providers` 提交展示项。方序默认不填此槽位，保留三项原有禁用按钮。右栏使用 `visual.src` 提供的 8 秒循环动画 WebP（120 帧），包含山间流雾、日光和湖面涟漪。`visual.position` 控制横向取景。`visual.motion` 设为 `none`，关闭整图平移。系统开启减少动态效果时，`visual.still` 指向原静态山水图。

## 部署与更换

先安装支持外观声明的 `user-auth`（本次配套版本为 `0.2.3-alpha.3-0.0.78`）。启用 `dsh-plugin-ui-brand` 整个 Bundle 后重载 Web 服务并刷新页面。此版本不需要适配模型插件。登录外观协议和字段约束见配套账号插件的 README。

更换时撤下原主题 Bundle，再启用另一份主题。每个主题提供自己的静态资源、外观声明、插槽组件与配色。未提供或有冲突的槽位各自恢复默认值。方序 Bundle 会同时停用 `ui-brand-official`，要恢复官方品牌请从 Profile 移除整个 Bundle，包括对官方行的覆盖。
