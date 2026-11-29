# DSH 工作空间协作规则

## 统一开发服务、构建与配置

用户于2026-11-10确认：本项目开发聊天可直接相互通信，协调接口、共享构建、配置、部署与验收；不得发送真实密钥、凭据或会话token。

- Web与Desktop共用一个服务端，开发联调唯一外部入口为 `http://127.0.0.1:3080`。内部IPC、用户执行环境、SSH和回调端点保留各自必要端口，不再长期维护另一套可见业务服务。
- 自建 `runtime/` 和旧开发状态已退役。下一阶段单独确认本地启动、Docker 启动和前后端部署。现有 `deploy/` 启动脚本与说明记录旧方案，插件测试使用独立的官方 DSH Profile。
- 开发阶段按全新项目处理。使用当前官方 DSH 基线、当前自研插件和空白测试数据。旧版本、旧环境和已有数据的迁移与向后兼容不属于开发或验收范围。当前版本的正常读写、账号隔离和重启回读仍需验证。详见 [全新项目开发基线](openwiki/project/plugin-development-rules.md#全新项目开发基线)。
- 本次部署目录归拢完成后，禁止在 `deploy/` 下新增文件或目录。维护时更新现有入口、配置和两份说明。测试产物、打包暂存和运行数据放到指定缓存目录或工作区外的部署目录。
- 交付的启动命令、模板和文档统一使用相对于项目根目录的宿主机路径。启动脚本按工作区位置解析项目文件。Docker 容器内的挂载目标按容器路径约定填写。
- 自研插件位于 `plugins/packages`，通过官方 Profile 和 Bundle 装配。构建包可在 `plugins/.cache/packages` 暂存。集成验收使用干净的原版 DSH，检查插件实际版本、权限和功能。
- 插件工程负责独立开发、测试和打包。通过核验的基础插件 `.tgz` 放在 `plugins/tgz/base`，其他插件 `.tgz` 放在 `plugins/tgz`。按包内 `package.json` 的 `name` 识别同一插件，每个包名只保留一份当前构建包。核验新包后删除该插件的旧版交付包和已过期的打包缓存。
- 公共构建、插件安装、配置应用和服务重启由主服务协调方排队。其他聊天不并行覆盖公共产物、不自行重启、不因3080占用改用其它端口。先识别进程归属，用户说会退出不代表已经退出，禁止误停用户进程。
- 单元、故障及组件测试可以用短生命周期夹具，结束即关闭；其配置不作为联调和用户验收来源。旧 `dsh-home`、`dsh-home-web-ui`、Desktop业务home及旧QA目录保留为历史数据，不擅自删除、重置、合并账号或迁移真实数据。
- Desktop只保留客户端偏好和本地执行代理，本地终端和代码执行保持本机；共享认证、会话、文件、附件和模型业务由3080服务端提供。Web的终端和代码执行经SSH到指定远端环境。
- 持久化、文件存储和 SSH 执行环境由部署配置提供。日常设置使用各插件自有的配置控制器、表单和存储。
- 模型配置全站共享，由独立 `model-configuration-ui` 插件复用官方 Models 表单、配置与适配器；`user-system` 消费该模型能力。启动及设置使用同一份全局模型状态。
- 新注册账号默认以普通成员身份直接启用，登录后进入独立个人系统及执行环境。历史待审核账号保留原状态并可受限登录查看状态。管理员可给指定的可用用户授予或撤销管理员权限，不得禁用或降权最后一位有效管理员。Web 和 Desktop 从同一个侧栏设置入口打开原生对话框。入口在功能权限中仅有一个「设置」授权项，授予成员访问个人设置，平台配置和保存仍逐项校验管理员权限。普通成员从侧栏底部退出，管理员从通用设置退出。运行时的 `owner` 身份不等于平台管理员。

## 已确认的产品方向：企业内部 Android 和 iOS 软件

以下需求确认于2026-11-10，作为后续聊天与开发的长期项目约定。当前仅记录和讨论，暂不实施；收到用户明确的开发指令后再开始。

- 面向企业内部使用，目标为可安装、独立启动的 Android 和 iOS 手机软件，具有自己的应用入口与界面。手机网页或 PWA 不作为本需求的最终交付目标。
- “类似网页端”只描述执行架构：手机软件承担视图与交互，连接 DSH 服务端，不代表产品形态是通过浏览器访问网页。
- Agent、模型调用、插件业务、文件读写、终端命令和代码执行均在服务器的执行环境中完成，不把完整执行环境迁到手机本地。
- 客户端负责输入、文件选择与上传、操作确认、进度和日志展示、结果查看与下载；上传文件的处理在服务器完成。业务权限由服务端判断。
- 手机软件复用现有 DSH 服务端能力。界面方案尚未确定，后续可能重新调整，不将当前桌面网页布局视为固定的移动端设计；本约定不取消现有 Web 客户端。
- 尚未选定移动端框架、打包或内部分发方式；上述方向不代表已授权创建移动项目、安装依赖或修改应用实现。

## 实现前确认功能与隔离边界

- 新增或修改任何功能或插件前，逐项确认权威数据和配置归属、读取与修改权限、实际执行位置、跨边界接口，以及更新或失败会影响哪些资源和进程。把判断写入当前任务的实现记录，按 [插件开发规则](openwiki/project/plugin-development-rules.md) 验收。边界未明确时先核对源码、现有接口和需求，再实现受影响部分。
- Harness 与插件双向解耦。通过官方公开扩展点装配，协作数据只经有版本和作用域的公开状态契约传递，变更事件通知消费方重新读取。受保护的操作由能力所有者经授权执行。
- 企业平台共用的模型配置、供应商凭据、平台插件安装及清单由中央服务管理。个人 Host 负责本账号工作区与执行，仅通过授权接口消费共享能力。私有会话、文件、任务和执行权限按账号与目标资源隔离，即使使用同一存储后端。全局模型配置及凭据变更须保持既有个人 Host 和工作区连接。平台插件清单由中央服务提供，个人 Host 的状态仅作为指定 Host 的运行观测。

## 前端界面

- 设计、实现、评审或改进前端界面时，使用唯一的 [UI设计标准规范](.agents/skills/ui-design-standards/SKILL.md) 按目标界面状态选择开发前、开发中、开发后流程，并遵循其中的全局规则与适用的专项参考。全局规则优先于专项参考及其他前端技能，用户当前明确要求仍然优先。
- 前端各阶段直接展示对应的图：开发前给预期效果图，开发中实现界面前及数据、异常状态影响目标时给预期效果图，已有界面评审或修复前给建议或修复目标图，完成后给实际界面图与预期对照。标明“预期”与“实际”，不只给文字或文件路径；现状截图不能代替预期效果图。
- 新增可见文案前，确认它能帮助用户定位、填写、操作、判断状态或作出决定，或者是需求明确要求的内容。已有页面标题、区块名、字段标签或按钮能表达同一信息时，只保留一处。
- 不为填充布局添加标题下的副标题、介绍段、装饰性标签或小字。保留必要的控件标签和无障碍名称，以及会影响操作的格式要求、权限说明、风险提示、空状态和错误反馈。占位文字不能替代字段标签。
- 交付前逐条检查改动范围内新增的可见文案。删掉复述标题、按钮或已有状态的文字。确认删减后用户仍能完成当前操作，并能理解操作结果和必要的业务错误。

## 功能版本与升级移植

- 用户于 2026-11-16 确认，后续以纯净官方 DSH 作为基线。自研能力用独立插件、配置、服务或客户端扩展实现，官方源码工作树保持原样。以 OpenWiki 中的 [需求功能清单](openwiki/project/requirements.md) 维护功能、验收口径和兼容性结论。自研插件遵循 [插件开发规则](openwiki/project/plugin-development-rules.md)。

- 记录官方基线版本与提交。在独立环境验证官方公开扩展点、插件依赖、隔离和部署。遇到缺失接口，先核对独立实现的可行性，将依赖、限制和上游接口建议写进清单。
- 旧工作树和已有历史快照用于分析旧方案。清单取代旧 Excel 记录流程，停止生成旧台账。任何交付记录均排除真实凭据、用户会话、配置密钥和运行数据。

各项目现有 `AGENTS.md` 的架构、代码与验证要求继续适用。

<!-- OPENWIKI:START -->

## OpenWiki

This repository has a generated `openwiki/` evidence index. It is optional just-in-time context, not required startup reading.

- Do not enumerate, preload, or search wikis at task start. Use retrieval when the user asks for it, when unfamiliar architecture or dependency behavior materially affects the task, or when source inspection leaves an important uncertainty. Stop once the question is grounded.
- When those conditions apply and OpenWiki retrieval tools are available, use `openwiki_search` for just-in-time context and `openwiki_read` for the relevant complete sections. If search returns `workspace_required`, ask which listed workspace to use and retry with its ID.
- Use `openwiki_list_workspaces` or `openwiki_list_wikis` when workspace membership itself needs to be discovered.
- If the retrieval tools are unavailable, read `openwiki/quickstart.md` and follow its links to the relevant pages.
- Treat source code and tests as authoritative. A brief's unknowns and review items are verification gaps, not automatic requirements.
- Prefer the narrowest quiet validation that proves the changed behavior. Preserve complete failure output.

Use the repository's documented maintenance process to refresh generated pages after source changes. Check its configuration and completed runs before relying on automatic updates. Do not hand-edit generated OpenWiki pages unless explicitly asked; prefer updating source code/docs and letting OpenWiki regenerate.

<!-- OPENWIKI:END -->
