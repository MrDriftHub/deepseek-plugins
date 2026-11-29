# DSH 平台插件管理

企业版基础 UI 插件，使用官方插件目录、安装对话框、插件和组件详情。侧栏从当前会话的内存权限状态判断管理员访问，打开面板时读取全局清单。浏览器通过 `/system/api/plugin-manager/` 请求平台服务操作，通过 `/system/api/plugins` 上传构建包。

管理员可在插件详情中操作组件开关和更新版本。待重启的变更在清单中单独标明，可在重启前调整。npm 安装使用服务端提供的仓库选项，构建包上传的大小上限由服务端决定。

可卸载的包由官方 PluginManager 从中央 Profile 移除。支持热卸载的 Profile 会即时应用。插件管理和账号认证是企业平台的基础能力，管理页面及其接口保护这两个包和组件的停用、卸载和替换操作。部署时通过官方 Profile 更新基础包。

## 原生 Profile 中央安装

使用原版 DSH 的 `plugin --profile web add` 将构建包安装到中央 Profile。构建包自带 Loader 装配，读取 `DSH_AUTH_PUBLIC_ORIGIN` 中浏览器访问的完整站点来源，例如 `https://dsh.example.com`。同一个 Profile 使用官方 WebServer、PluginManager、HMR，以及账号服务公开的 `userAuth` 会话和权限接口。界面使用 `/system/api/plugin-manager/` 和 `/system/api/plugins`。

上传的构建包按摘要保存在中央 Profile 的 `.platform-plugin-archives`，由官方 PluginManager 决定安装和启用状态。相同构建包重复上传保持现状。更新归档时，先检查原版本是否能恢复，再热替换。新版启动失败时会恢复原版本和启用状态。

界面采用以 MIT 发布的 DeepSeek Harness 0.2.2-rc.3 组件。插件只注册管理页面与其操作。企业 Profile 的账号插件管理通用折叠菜单和 Creator 入口策略，生命周期独立于插件管理页面。项目使用正式发布的 DSH 客户端 SDK 独立构建。
