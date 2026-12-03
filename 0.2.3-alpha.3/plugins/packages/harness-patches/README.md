# Harness 补丁

用于 Harness Web `0.2.3-alpha.3` 的基础 Bundle。每项补丁都有独立的 Cordis 条目。管理员在插件管理中启停对应条目后，刷新报告所在的浏览器页面即可使用新的配置。

| Cordis 条目 | 用途 | 验证方法 |
|---|---|---|
| `harness-patches-html-relative-images` | 在右侧 HTML 预览中显示会话工作区的图片 | 打开含 `<img src="charts/monthly.png">` 的报告，启用后刷新可显示会话工作区中的图片，停用后刷新恢复官方预览。 |

Alpha.3 的官方交互预览支持同目录相对引用的传统 JavaScript 和 CSS。本补丁继续提供会话工作区图片读取，在静态和交互模式下均可使用。启用补丁后默认使用「HTML（工作区图片）」，可通过「打开方式」选择官方 HTML 预览。

以单个 `/` 开头的图片路径从当前会话的工作区根目录读取，`file://` 地址不读取。

### 图片路径

| HTML 中的 `img src` | 图片位置 |
|---|---|
| `charts/monthly.png` 或 `./charts/monthly.png` | 报告文件所在目录下的 `charts/monthly.png` |
| `/report_2026_09_11/charts/01-monthly.png` | 当前会话工作区根目录下的 `report_2026_09_11/charts/01-monthly.png`，报告可以位于任意子目录 |

两种写法都通过会话文件服务读取 PNG、JPEG、GIF、WebP。缺少单张图片时其余报告仍可预览。工作区根写法仅用于图片，`file://`、`//host` 和超出工作区的路径不参与工作区读取。

Bundle 根条目 `harness-patches` 提供 Web 入口。添加补丁时，为它声明子条目、稳定标识和对应元数据。宿主通过 `harness-patches/collect-v1` 收集已启用标识，浏览器入口仅注册当前启用的模块。资源访问通过各模块对应的公开接口完成。
