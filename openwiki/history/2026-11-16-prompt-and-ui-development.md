---
type: history
title: 2026.11.16 提示词插件优化
description: 保留提示词、模型与轨迹插件的交付、权限和交互测试记录。
tags: [history, prompt, model, trajectory]
---

# 2026.11.16 提示词插件优化

> 历史记录。版本、任务分工与验收结果对应原记录时点，按[需求功能清单](../project/requirements.md)和当前源码核对现状。

完成 `prompt-enhancer`、`ui-model` 和 `ui-trajectory` 的实际交互和权限验收。只在这三个插件内修改业务实现。`runtime`、Compose、认证和环境归「2026.11.16 基础设施插件开发」，技能商店归「2026.11.15 基础设施插件开发」。你在历史对话中参与了部署目录整理，这次把仍发现的运行或脚本问题反馈给平台负责人。 [现状及证据](project-review-and-assignments.md)

## 三个插件都按状态决定 UI

- 直接从官方宿主或平台发布的内存快照读取当前账号、能力、会话、模型目录等最少字段。禁止导入 `user-auth`、`ui-model` 或其他业务插件的包、类型和构建产物。保留官方 npm SDK 的公开类型和接口。已有宿主状态优先复用，缺少字段时找平台负责人统一定义数据字段和授权版本。
- 企业端可从 `/auth/state/v1/me`、`/auth/features/v1/me` 初始化宿主的权限快照，页面只订阅自己需要的值。别在每个组件重复拉取，也别把登录态存进全局可变对象或 `localStorage`。权限未知、旧账号或连接失效时，管理员入口先隐藏，清理已经加载的敏感内容。授权变更要同步生效。官方个人版可以保留独立安装能力，企业部署必须显式启用企业权限规则，鉴权服务失联时不能退到个人版权限。 [现有状态端点](../../plugins/packages/user-auth/src/index.ts#L511)
- 平台模型供应商与密钥管理是管理员入口。成员可以使用授权模型、选择当前会话模型和思考程度。轨迹按企业功能授权与当前会话权限共同决定。提示词按当前会话权限开放。每个入口都测菜单、页面直达、原接口、已建立的流及撤权，浏览器传来的角色和能力不能用于服务端授权。

## 任务一　提示词改写与悬停建议

模型选择已经读宿主状态，但取会话列表第一条，可能和当前输入框不一致。悬停建议当前直接写入草稿，非空时 Tab 会触发改写。后端有同源限制，但按提交的 `sessionId` 读取历史和模型，企业端还要确认账号是否能访问该会话。 [模型读取](../../plugins/packages/prompt-enhancer/src/client/models.ts#L53) · [当前草稿逻辑](../../plugins/packages/prompt-enhancer/src/client/EnhancerButton.tsx#L156) · [后端路由](../../plugins/packages/prompt-enhancer/src/routes.ts#L247)

1. **空输入框只显示淡色建议。** 悬停或现有触发方式得到建议后，将预览保存在当前会话的内存状态里。用户按 Tab 后才写成可编辑草稿，禁止自动发送。建议无效、返回 `NONE` 或当前没有建议时，Tab 保留宿主行为。不要干扰 Tab 焦点、中文输入法、`/` 命令和 `@` 引用。
2. **有草稿时保留显式改写按钮**和可编辑结果。改写请求返回前，如果用户继续编辑、换会话、失焦或撤权，旧结果不能覆盖新草稿。附件列表和引用保持原样。当前请求只有附件数量提示，将这一行为写清楚。需要读取真实图片或文件内容时应走已授权的官方附件接口。
3. **模型下拉列表使用已配置的模型。** 空配置继承当前会话或官方默认状态，保留允许的思考程度。两段用户指定的默认指令按原文内置，建议长度保留可配置的 `${maxChars}`（默认 160），保存的自定义指令优先。改写与建议都用作者第一人称。用现有 `/config` 结果和实际发送给模型的输入验证默认、自定义、清空和修改字数的差别。
4. **后端先校验当前可信账号和目标会话**，再读取最近对话、选模型或发出模型调用。保留输入限制、超时、取消。测试成员不能提交另一账号的会话 ID，状态缺失也不能触发模型调用。记录默认会带最近 6 条文本及悬停默认启用的实际效果，生产默认值由主协调者确认。 [当前默认值](../../plugins/packages/prompt-enhancer/src/index.ts#L59) · [现有草稿测试](../../plugins/packages/prompt-enhancer/tests/draft.spec.mjs)

## 任务二　模型与轨迹

| 插件 | 保留 | 必须改和验证 |
| --- | --- | --- |
| `ui-model` | 保留现有 UI、官方 Config 和设置协议、成员的授权模型列表。旧 `/system/api` 已有管理员检查。 | 删除 `user-auth/lib` 别名以及表单和测试对旧 Harness 的读取。企业 Models 管理和 onboarding 槽位增加真实状态门禁，成员选模和全站配置分开。核对 `managementOrigin` 及实际管理路由，验证管理界面、直接 HTTP／Remote 和旧连接都拒绝未授权读写。用官方个人版单装测原有功能。 [槽位注册](../../plugins/packages/ui-model/src/client/index.ts#L136) · [构建](../../plugins/packages/ui-model/scripts/build.mjs#L52) · 已有管理员复核（历史路径：`runtime/server/management/src/server/index.ts#L259`） |
| `ui-trajectory` | 保留官方 `session/events`、`session/follow` 权限监听及已有的丢失会话权限清理。 | 用功能状态控制侧栏和主页面。验证历史、实时、图像和 `toolResults/watch` 一致授权，撤权能停止已打开的流。官方一般资源检查对 `owner` 有特殊行为，须用真实企业入口做双账号测试。单独装载时验证长历史、语法分块、会话切换以及卸载恢复官方轨迹。 [界面与会话校验](../../plugins/packages/ui-trajectory/src/client/index.ts#L103) · [工具结果 Remote](../../plugins/packages/ui-trajectory/src/index.ts#L92) |

## 怎么交付

自己能完成的先做并报告。按管理员、获授权成员、未授权成员、状态未就绪、撤权时页面仍打开五种状态走完整路径。至少跑一次官方 Windows rc.3 干净 profile 的真实 UI，分别录明静态过包、独立加载、功能验收的结果。企业双账号与 3080 等待平台装配后验收。回报包名、变动文件、版本、SHA-256、真实测试结果及仍未验证的路径。`ui-model` 的最终包在 `plugins/tgz/base`，提示词和轨迹在 `plugins/tgz`，主协调者核对归档唯一性与版本。用户要求的「空框预览，按 Tab 才插入」是验收动作，旧单测与此冲突时修正单测。

## 执行结果

### 包与归档

| 项 | 值 |
| --- | --- |
| 包名 | `dsh-plugin-prompt-enhancer` |
| 版本 | `0.2.2-rc.3-0.2.15` |
| 归档 | `plugins/tgz/dsh-plugin-prompt-enhancer-0.2.2-rc.3-0.2.15.tgz`（52,654 B） |
| SHA-256 | `6725698DCD015DFDF1D133D4C57B969921462BA571BCC360EABF2ADC3609F5F4` |
| 安装 | 官方 Windows Desktop rc.3 的 `desktop` profile，`plugin_manager install_bundle` 返回 `applied`（0.2.14 → 0.2.15） |

### 交互（任务一）

- **悬停只出预览，不碰草稿**：删除建议回调里的 `inputActions.setDraft(text)`；建议存入当前会话内存状态，以 fixed 定位的 `.dpe-ghost` 层画在输入框内容区上方（`opacity: .45`、`pointer-events: none`、`aria-hidden`），不聚焦、不改输入框样式。
- **Tab 才插入**：草稿为空且有预览时，Tab 写入可编辑草稿并清除预览；草稿非空时 Tab 维持改写；无预览、预览为空白、带修饰键、输入法组词中、`/` 或 `@` 触发时一律不拦截。
- **预览清理**：开始输入、指针离开输入卡、切换会话、开始改写、悬停开关关闭、撤权、卸载。
- **改写结果防覆盖**：沿用 `sameDraft`；返回前草稿被改、切换会话或组件卸载时丢弃结果；改写按钮保留。
- 附件仍只传数量提示，不读取图片/文件内容；草稿与引用不动。
- 模型下拉改为优先读取当前输入框所在会话（`models.ts` 的 `setActiveSession`），不再固定取会话列表第一条。

### Host 与权限

- 新增 `authorizeSession`：在读取历史、解析模型、发起模型调用之前，经 `ctx.userAuth.resolveSessionId` 校验当前可信账号与目标会话；账号未批准/停用、缺 `system.self.access`、会话不属于本账号时返回 403（`session_required`/`session_forbidden`/`account_forbidden`/`capability_missing`）。没有 `userAuth` 服务的官方个人版放行。
- `permission.ts` 按交接文档的 `authorizationState` 契约实现：`ready`、`revision`、`state.role/approval/enabled/capabilities`、`grants`、`administrator`；未注册该服务时回退个人版。`feature.settings` 控制设置入口，`system.self.access` 控制输入框手势；未知/未就绪/撤权隐藏入口并中止在途请求。开发期可用 `globalThis.__DSH_PROMPT_ENHANCER_PERMISSION__` 模拟五种状态。

### 真实执行记录

| 命令 | 结果 |
| --- | --- |
| `node scripts/build.mjs` | `client bundle: 79152 bytes, 14 modules`，exit 0 |
| `node scripts/build.mjs --test` | `tests 43 / pass 43 / fail 0` |
| `pnpm pack`（仓库固定 pnpm 11.28.5） | 产出上述 tgz |
| `GET http://127.0.0.1:60999/plugins/prompt-enhancer/config` | 200；`hoverSuggest=true`、`hoverDelayMs=2000`、`enhanceOnTab=true`、`maxSuggestChars=160`；默认改写 3442 字符、默认建议 2190 字符（含 `at most ${maxChars} characters`） |
| `POST /plugins/prompt-enhancer/suggest` `{"sessionId":"nonexistent"}` | 200 `{"ok":true,"text":""}`（个人版无 `userAuth`；无历史时不调用模型） |
| `POST /plugins/prompt-enhancer/enhance` 带 `Origin: https://evil.example` | 403（同源校验生效） |
| `plugin_manager install_bundle` | exit 0，依赖从 0.2.14 升到 0.2.15 |

### 覆盖状态

- 个人版（无 `authorizationState`）：已在官方 Windows Desktop 安装并通过 `/config` 验证，设置入口保留。
- 管理员 / 获授权成员 / 未授权 / 未就绪 / 撤权中：`permissionOf` 与 `usePermissionValue` 的映射已实现，可用 mock 钩子切换；**尚未在真实浏览器中逐态点验**。

### 未验证项

- 真实浏览器里的淡色预览渲染与 Tab 插入（本机没有浏览器自动化；需在 `http://127.0.0.1:60999` 人工悬停空输入框、按 Tab 复核）。
- 企业双账号的 403、撤权关闭已建立流（需要平台 `authorizationState` 服务与 3080 装配）。
- 真实会话的模型调用与历史注入（个人版需人工打开一个会话验证）。
- 长历史、附件实际内容读取（当前明确只提示数量）。

### 反馈给平台负责人

- `D:\Program Dockers\dsh\config\plugins` 仍保留 `storage-gateway`、`terminal-execution`、`user-management`、`user-personal-center`、`user-system`、`ui-settings-entry` 等已退役目录；runtime 的新 `docker-config` 已改为忽略未知目录，但部署侧仍建议在维护窗口清理。
- `plugins/tgz` 与 `plugins/tgz/base` 的归档版本需按包名唯一性再核对一次；提示词归档已只保留 0.2.15。

### `ui-model` 0.2.2-rc.3-0.0.26

- **归档**：`plugins/tgz/base/dsh-workspace-ui-model-0.2.2-rc.3-0.0.26.tgz`（1,495,569 B），SHA-256 `A0B2C525B7C88361EF12E91CF6FBFC2F571BFAE5EC75CB533CD0AABB675D4B84`；已删除 0.0.25 归档与暂存缓存。
- **解耦**：`scripts/build.mjs` 删除 `@dsh-workspace/user-auth` 与 `.../core` 的声明别名；测试不再读取 `harness/packages/*`、harness `tsconfig`/`node_modules`、`scripts/dsh-runtime.mjs`、`user-auth/public/auth.css`；删除无法在本工作区运行的 playwright 表单用例。
- **门禁**：新增 `src/client/permission.ts`（按冻结契约的 `AuthorizationSnapshot`、revision 去重、unknown/denied/member/admin 四态、`platform.settings.write` 唯一授权依据、`dsh:identity-changed` 与 focus 刷新、`globalThis.__DSH_UI_MODEL_PERMISSION_MOCK__` 测试钩子）；`settings.section` 与 `settings.onboarding` 只在 admin 且 `/system/api/me` 同时含 `platform.settings.read`/`write` 时注册，撤权销毁注册；原 `/system/api` 服务端管理员检查未改。
- **真实结果**：`node scripts/build.mjs --check` 通过（修复了改动前 `operations.ts:86` 的 TS2322）；`node scripts/build.mjs` 通过；`node --test tests/*.test.mjs` **34 通过 / 0 失败**；`pack` 通过（经 `npm_execpath` 包装）。
- **未验证**：真实管理员/成员 UI、`authorizationState` 实机接入、401/403/503 撤权链路、浏览器表单自动化、Host 运行时单测（缺 rc.3 peer）。

### `ui-trajectory` 0.2.2-rc.3-0.1.5

- **归档**：`plugins/tgz/dsh-workspace-ui-trajectory-0.2.2-rc.3-0.1.5.tgz`（7,235,060 B），SHA-256 `4F6BF546F7808020D6C13EA0800672E5D7AE8DB9F5AFC1E5E86EB66FABED89DF`；已删除 0.1.4 归档与暂存缓存。
- **门禁**：新增 `src/client/permission.ts`（unknown/granted/denied、revision 排序、readiness 丢失回 unknown、按名称绑定 `authorizationState`、`globalThis.__DSH_TRAJECTORY_PERMISSION__` 钩子）；侧栏与主页面只在 granted 时注册，未知/拒绝时直接不注册（直达 `selectPanel('trajectory')` 被拒）；撤权先释放会话引用再注销 slot。
- **撤权**：`toolResults/watch` 声明 `resources: { session }`，打开与每帧都重新 `remoteAccess.allows`；`whenAccess` 失效会释放引用并由官方会话控制器关闭页面/follow 流。
- **真实结果**：`node scripts/build.mjs` 通过（61 个产物）；`--check` 通过；`pnpm run test` **17 文件 / 313 用例通过 + 4/4 bundle 检查**；`pack` 通过；`check-packages` 通过（221 文件）。
- **未验证**：真实 GUI 的出现/撤销、长历史与语法分块渲染、卸载恢复官方轨迹、企业双账号与网关拒绝；需真实 profile。
