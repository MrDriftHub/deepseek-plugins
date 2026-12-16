# Harness 补丁

用于 Harness Web `0.2.3-alpha.3` 的基础 Bundle。每项补丁都有独立的 Cordis 条目。管理员在插件管理中启停对应条目后，刷新 Web 页面即可使用新的配置。

| Cordis 条目 | 用途 | 验证方法 |
|---|---|---|
| `harness-patches-browser-compat` | 补齐旧 Chromium 的工作台启动语法、浏览器 API 和会话文件地址解析 | 在目标浏览器打开 Web 并进入会话，核对工作台加载、对话和文件预览。 |
| `harness-patches-style-compat` | 恢复旧浏览器中的工作区目录列表、输入区背景、页签渐隐、轮次预览和弹层定位 | 从「添加工作区」浏览目录。滚动长会话，打开输入区下方的统计和用量详情。打开长标题页签，悬停在会话轮次上，再打开通用菜单和模型选择器。启停后刷新生效。 |
| `harness-patches-desktop-capabilities` | 向已登录的 Web 账号报告服务器桌面能力不可用 | 登录并打开带产物的会话，确认两条桌面探测返回空应用列表和不可用状态。 |
| `harness-patches-html-relative-images` | 在右侧 HTML 预览中显示会话工作区的图片 | 打开含 `<img src="charts/monthly.png">` 的报告，启用后刷新可显示会话工作区中的图片，停用后刷新恢复官方预览。 |

## 旧 Chromium 兼容

通过 `webserver/index-inject` 在工作台启动前加载兼容脚本。脚本按浏览器能力补齐 `Promise.withResolvers`、`structuredClone`、数组方法、URL 判断和取消信号相关 API。

旧 Chromium 无法从 `dsh-resource://file/session/…` 提取资源类型时，补丁校正该地址的 `hostname`，让右侧预览找到原版会话文件资源提供方。文件读取和访问控制由原版工作区文件接口执行。

通过 WebServer 的首页和静态资源扩展点，为无法解析类静态初始化块的浏览器加载兼容主脚本。兼容产物由当前镜像的官方 `index-BeE8uOOg.js` 生成，主脚本及浏览器 API 补丁随归档分发，部署时支持离线加载。升级 Harness 时核对新镜像的主脚本与浏览器实测结果。需要重新生成时，在插件目录执行 `node scripts/prepare-browser-compat.mjs /path/to/index-BeE8uOOg.js`，脚本会校验输入的构建指纹。

首轮试验以 macOS ARM64 的 Chromium `92.0.4506.0` 为基线。Windows 10 生产浏览器、企业独立登录页和 Worker 等入口需独立验收。

## 旧浏览器样式兼容

样式回退在 `src/style-compat/` 按组件维护。`index.js` 统一装配，由 `npm run build` 生成脚本和样式。`style-compat.js` 通过 WebServer 的首页注入事件加载这两项产物。

| 文件 | 浏览器能力与验收 |
|---|---|
| `composer-backdrop.css` | `color-mix()` 不可用时，用当前主题底色恢复输入区的渐隐背景。滚动长会话，检查浅色和深色主题下正文与用量统计的可读性。 |
| `trigger-menu.css` | Chromium 92 能识别背景模糊，但菜单下的正文仍可能清晰可见。缺少 `color-mix()` 或背景模糊能力时，为输入框的半透明菜单加上主题底色。在长会话中输入 `/` 或点击「＋」，检查浅色和深色下的文字遮挡、选中和关闭。 |
| `workspace-directory.css` | 缺少 `dvh` 时用 `vh` 计算「选择工作区目录」的高度。核对长列表滚动、进入子目录、显示隐藏文件和短窗口下的底部按钮。升级时核对原版中英文弹窗的 `aria-label`，确保「新建文件夹」弹窗不受影响。 |
| `dockkit-tabs.css` | 旧 Chromium 需使用有前缀的遮罩属性。用长标题页签核对选中、悬停和键盘聚焦时的渐隐及关闭按钮。 |
| `turn-navigator.js`、`turn-navigator.css` | 容器查询单位不可用时，按会话栏测量尺寸。核对悬停预览、分栏变窄后的隐藏以及恢复宽度后的重新显示。 |
| `anchored-menus.js`、`anchored-menus.css` | 锚点定位不可用时，依据触发按钮定位。核对原版菜单、模型选择器及子菜单，以及会话统计、用量和上下文占用弹层，并覆盖边缘翻转、滚动和缩窄视口。 |

本目录用于原版控件的样式兼容。自研插件的样式回退随该插件的组件维护和发布。新增回退时优先使用 `@supports`。需要测量或定位时，使用原版公开的 DOM 属性或可明确定位的组件标识。核对旧浏览器和支持原属性的浏览器，再把缺失能力和验收入口记在上表。

## Web 桌面能力探测

Web 工作台通过 `/open-in-app/apps` 和 `/api/present.host` 查询服务器桌面能力。通过现有 WebServer 认证的企业账号会收到空应用列表和桌面不可用的状态。补丁只处理这两条 `GET` 查询。打开应用、显示文件位置和读取工作区文件继续使用各自的原版入口及权限检查。

## HTML 图片预览

Alpha.3 的官方交互预览支持同目录相对引用的传统 JavaScript 和 CSS。本补丁继续提供会话工作区图片读取，在静态和交互模式下均可使用。启用补丁后默认使用「HTML（工作区图片）」，可通过「打开方式」选择官方 HTML 预览。

以单个 `/` 开头的图片路径从当前会话的工作区根目录读取，`file://` 地址不读取。

### 图片路径

| HTML 中的 `img src` | 图片位置 |
|---|---|
| `charts/monthly.png` 或 `./charts/monthly.png` | 报告文件所在目录下的 `charts/monthly.png` |
| `/report_2026_09_11/charts/01-monthly.png` | 当前会话工作区根目录下的 `report_2026_09_11/charts/01-monthly.png`，报告可以位于任意子目录 |

两种写法都通过会话文件服务读取 PNG、JPEG、GIF、WebP。缺少单张图片时其余报告仍可预览。工作区根写法仅用于图片，`file://`、`//host` 和超出工作区的路径不参与工作区读取。

Bundle 根条目 `harness-patches` 提供 Web 入口。添加补丁时，为它声明子条目、稳定标识和对应元数据。需要在工作台启动前运行的模块通过官方首页注入事件接入。使用 Client 槽位的模块由宿主通过 `harness-patches/collect-v1` 收集已启用标识，再由浏览器入口注册。资源访问通过各模块对应的公开接口完成。
