# YuJun · 朱印山水

面向 DSH `0.2.3-alpha.3` 的可选 Web 主题。品牌资源、名称、登录外观和工作台配色归主题包管理。账号、工作区、会话、模型和用户设置由各自的插件管理。

## 公开接口

| 展示位置 | 接入方式 |
|---|---|
| 登录、注册、账号和准备页 | 通过 `user-auth/brand`、`user-auth/background`、`user-auth/palette` 和 `user-auth/visual` 提供应用名及图标、页面底色、控件配色和右栏山水。卡片布局及所有操作仍由账号插件维护。 |
| 侧栏 | `sidebar.brand.mark` 提供 YJ 朱印，`sidebar.brand.name` 提供 YuJun 名称。任一槽位单独存在时即可使用。 |
| 宿主对话首页 | `conversation.hero.brand.mark` 提供朱印，`conversation.hero.frame` 在空白页绘制 10 秒循环的云雾山景，原样传递子内容。开启减少动态效果后显示静态图。 |
| 普通对话首页 | `dsh-plugin-app-chat` 从 0.2.4 起在空白页声明 `ordinary-chat.hero.brand.mark` 和 `ordinary-chat.hero.frame`，分别复用朱印和山景。 |
| 明暗配色 | `theme.overrideTokens` 注册一层可撤销的颜色。 |
| Web 初始文档和安装图标 | `webServer.tapIndex` 配置初始标题、图标和清单。九个公开资源使用固定路径、同源策略和 ETag。 |

本版本保留宿主标题、预览标记、输入框、生成状态、设置说明和启动画面。工作台启动后的页签标题由宿主构建参数 `DSH_CLIENT_TITLE` 控制。模型及日志上传说明继续使用真实名称。未改写宿主组件、客户端 DOM 或其他插件的翻译。

## 缺少插件或槽位时

工作台配色依赖宿主的 `theme` 服务。六个客户端槽位分别订阅，声明后生效，撤销后仅释放对应内容。未启用 `dsh-plugin-app-chat` 时，宿主对话首页仍可使用山景。普通对话未声明相应槽位时，保留原页面。没有公开接口的位置由页面自行显示，可能出现宿主默认图标或名称。

登录外观需要支持外观协议的 [dsh-plugin-core-authentication](../dsh-plugin-core-authentication/README.md)。未安装账号插件或未请求某项外观时，主题不会创建登录页或接管认证。`appearance.json` 中的 `background`、`visual`、`providers` 可分别省略。缺少背景色时，安装清单采用 `colors.surface`。默认省略 `providers`，保留原有三项禁用按钮。设置空数组则通过 `user-auth/providers` 隐藏这些展示项。

右栏使用 `visual.src` 提供的 8 秒循环动画 WebP（120 帧），包含山间流雾、日光和湖面涟漪。`visual.position` 控制横向取景。`visual.motion` 设为 `none`，关闭整图平移。系统开启减少动态效果时，`visual.still` 指向原静态山水图。

## 部署与更换

启用 `dsh-plugin-theme-yujun` 整个 Bundle 后重载 Web 服务并刷新页面。更换时先撤下旧主题，再启用另一份，避免重复占用同一客户端槽位。账号插件对无效或重复的外观数据按项回退。YuJun Bundle 会同时停用 `ui-brand-official`，要恢复官方品牌请从 Profile 移除整个 Bundle，包括对官方行的覆盖。工作台页签产品名仍由镜像构建参数控制。
