# Harness 补丁

本目录维护 Harness Web `0.2.2-rc.3` 的构建期补丁和运行期 Bundle。两者的生效方式不同。

## 构建期子智能体补丁

`patches/subagent-execution.patch` 只修改官方本地子智能体管理器，在新建和冷恢复时用 `platform.subagentExecution.setup` 包裹初始化，在向子智能体或根智能体投递 `steer` 和 `followup` 消息时用 `deliver` 切换到接收方的执行环境。现有 `agent/created` 在工作目录初始化后才触发。工作空间插件继续负责账号绑定、路径校验和 SSH 执行环境。服务未挂载时沿用官方流程，接口不完整时拒绝执行。

镜像构建在官方源码副本根目录执行 `sh <本插件目录>/scripts/apply-patches.sh "$DSH_COMMIT"`。脚本校验固定提交、目标文件摘要和补丁适用性。使用 Git 检出时还会核对 HEAD。追加 `--check` 可只读检查。升级宿主时先确认官方扩展点是否已支持这两个阶段，再决定是否继续维护补丁。

补丁和脚本不进入运行包，变更需要重建 Web 镜像。运行期 Cordis 条目的启停不影响子智能体账号绑定。在本插件目录设置 `DSH_SOURCE` 指向该版本官方源码根目录，再运行 `pnpm test` 可在临时副本验证补丁。

## 构建期工作区首页补丁

`patches/workspace-startup.patch` 保留官方默认工作区初始化和已选会话恢复。仅当首页通过 `webserver/index-inject` 收到 `DSH_EXTERNAL_SESSION_HOME` 时，工作区将首次导航交给首页，通过 `uiWorkspace.homeReady` 通知初始化完成。恢复选中的空白会话直接打开原 ID，不调用新建。没有该标记时沿用官方启动流程。用户主动新建、切换工作区、账号鉴权及会话存储流程保持原样。

Web 镜像构建时在官方源码副本运行 `scripts/apply-workspace-patch.sh`，校验目标文件后单独编译并替换工作区客户端。修改此补丁需要重建 Web 镜像。

## 运行期 Web 补丁

每项 Web 补丁都有独立的 Cordis 条目。部署人员在 Web Profile 中配置对应条目的启停状态，重启 Web 后刷新页面即可使用新的配置。

| Cordis 条目 | 用途 | 验证方法 |
|---|---|---|
| `harness-patches-browser-compat` | 适配旧 Chromium 的工作台、浏览器 API、会话文件地址、PDF 预览和终端 | 在目标浏览器进入会话，核对工作台加载、文件预览及终端命令回显。 |
| `harness-patches-style-compat` | 恢复旧浏览器中的表格预览、工作区目录列表、输入区背景、页签渐隐、轮次预览和弹层定位 | 从「添加工作区」浏览目录。滚动长会话，打开输入区下方的统计和用量详情。打开长标题页签，悬停在会话轮次上，再打开通用菜单和模型选择器。启停后刷新生效。 |
| `harness-patches-desktop-capabilities` | 向已登录的 Web 账号报告服务器桌面能力不可用 | 登录并打开带产物的会话，确认两条桌面探测返回空应用列表和不可用状态。 |
| `harness-patches-html-relative-images` | 在右侧 HTML 预览中显示会话工作区的图片 | 打开含 `<img src="charts/monthly.png">` 的报告，启用后刷新可显示会话工作区中的图片，停用后刷新恢复官方预览。 |

## 旧 Chromium 兼容

通过 `webserver/index-inject` 在工作台启动前加载兼容脚本。脚本按浏览器能力补齐 `Promise.withResolvers`、`structuredClone`、数组方法、URL 判断和取消信号相关 API。

旧 Chromium 无法从 `dsh-resource://file/session/…` 提取资源类型时，补丁校正该地址的 `hostname`，让右侧预览找到原版会话文件资源提供方。文件读取和访问控制由原版工作区文件接口执行。

通过 WebServer 的首页和静态资源扩展点，为无法解析类静态初始化块的浏览器加载兼容主脚本。兼容产物由当前镜像的官方 `index-Ciz7DZxv.js` 生成，主脚本及浏览器 API 补丁随归档分发，部署时支持离线加载。升级 Harness 时核对新镜像的主脚本与浏览器实测结果。需要重新生成时，在插件目录执行 `node scripts/prepare-browser-compat.mjs /path/to/index-Ciz7DZxv.js`，脚本会校验输入的构建指纹。

Chromium 92 的 PDF 预览脚本和内嵌 Worker 由 `scripts/build-pdf-compat.mjs` 在打包时核对官方脚本指纹后一起转译。预览脚本沿用登录校验，先由 `clientModules.fetchBundle` 校验请求的官方资源。其他浏览器使用官方脚本。该补丁不经手 PDF 数据，不改变附件权限。验收时从普通聊天中的「渲染文档」打开 PDF，核对首页、末页及重新打开的结果。

Chromium 92 的终端脚本由 `scripts/build-terminal-compat.mjs` 在打包时转译。脚本核对当前版本的官方 `client.terminal.js` 指纹，并将 xterm 的类静态初始化块转换为该内核可解析的语法。该浏览器通过 `plugins/terminal-chrome92/` 加载终端资源，避免命中已缓存的旧脚本。终端与 PDF 预览共用登录和资源版本校验，终端会话、SSH 连接和命令权限保持原样。验收时保留浏览器缓存，正常刷新页面，在工作区右侧新建终端，运行 `pwd` 并核实输出目录。

## 旧浏览器样式兼容

样式回退在 `src/style-compat/` 按组件维护。`index.js` 统一装配，由 `npm run build` 生成脚本和样式。`style-compat.js` 通过 WebServer 的首页注入事件加载这两项产物。

| 文件 | 浏览器能力与验收 |
|---|---|
| `excel-preview.js` | Chromium 92 会忽略原版表格组件的 `@scope` 样式。构建时由 `scripts/excel-preview-css.mjs` 核验官方 `client.excel.js` 指纹，提取随包样式并将选择器限定在 `[data-excel-preview]` 内。仅在 Chromium 92 中加载。打开 XLSX 核对单元格、工作表标签和只读公式栏，切换到其他面板核对样式。 |
| `sidebar-panels.css` | 浏览器不支持 `:has()` 时，按 `aria-current` 显示左侧栏当前页面。切换页面、移开鼠标、收起和展开侧栏，核对只有当前页保持选中，悬停时背景不叠加。 |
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

本补丁在静态和交互预览中均可读取会话工作区图片。交互预览还支持同目录相对引用的传统 JavaScript 和 CSS。启用补丁后默认使用「HTML（工作区图片）」，可通过「打开方式」选择官方 HTML 预览。

以单个 `/` 开头的图片路径从当前会话的工作区根目录读取，`file://` 地址不读取。

### 图片路径

| HTML 中的 `img src` | 图片位置 |
|---|---|
| `charts/monthly.png` 或 `./charts/monthly.png` | 报告文件所在目录下的 `charts/monthly.png` |
| `/report_2026_09_11/charts/01-monthly.png` | 当前会话工作区根目录下的 `report_2026_09_11/charts/01-monthly.png`，报告可以位于任意子目录 |

两种写法都通过会话文件服务读取 PNG、JPEG、GIF、WebP。缺少单张图片时其余报告仍可预览。工作区根写法仅用于图片，`file://`、`//host` 和超出工作区的路径不参与工作区读取。

Bundle 根条目 `harness-patches` 提供 Web 入口。添加补丁时，为它声明子条目、稳定标识和对应元数据。需要在工作台启动前运行的模块通过官方首页注入事件接入。使用 Client 槽位的模块由宿主通过 `harness-patches/collect-v1` 收集已启用标识，再由浏览器入口注册。资源访问通过各模块对应的公开接口完成。
