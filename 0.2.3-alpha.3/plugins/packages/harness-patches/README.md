# Harness 补丁

用于 Harness Web `0.2.3-alpha.3` 的基础 Bundle。每项补丁都有独立的 Cordis 条目。管理员在插件管理中启停对应条目后，刷新 Web 页面即可使用新的配置。

| Cordis 条目 | 用途 | 验证方法 |
|---|---|---|
| `harness-patches-browser-compat` | 补齐旧 Chromium 的工作台启动语法、浏览器 API 和菜单定位 | 在目标浏览器打开 Web 并进入会话，核对工作台加载、对话和模型菜单。停用后重新加载页面，可复现原版行为。 |
| `harness-patches-html-relative-images` | 在右侧 HTML 预览中显示会话工作区的图片 | 打开含 `<img src="charts/monthly.png">` 的报告，启用后刷新可显示会话工作区中的图片，停用后刷新恢复官方预览。 |

## 旧 Chromium 兼容

通过 `webserver/index-inject` 在工作台启动前加载兼容脚本。脚本按浏览器能力补齐 `Promise.withResolvers`、`structuredClone`、数组方法、URL 判断和取消信号相关 API。完全缺少 CSS 锚点定位时，为工作台通用菜单和模型选择器提供定位回退。

通过 WebServer 的首页和静态资源扩展点，为无法解析类静态初始化块的浏览器加载兼容主脚本。兼容产物由当前镜像的官方 `index-BeE8uOOg.js` 生成，主脚本及浏览器 API 补丁随归档分发，部署时支持离线加载。升级 Harness 时核对新镜像的主脚本与浏览器实测结果。需要重新生成时，在插件目录执行 `node scripts/prepare-browser-compat.mjs /path/to/index-BeE8uOOg.js`，脚本会校验输入的构建指纹。

首轮试验以 macOS ARM64 的 Chromium `92.0.4506.0` 为基线。Windows 10 生产浏览器、企业独立登录页和 Worker 等入口需独立验收。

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
