---
type: history
title: 2026.11.15 基础设施插件开发
description: 保留持久化、文件后端和技能商店的任务、测试结果与待联调事项。
tags: [history, persistence, storage, skill-marketplace]
generated: { by: "codex", at: "2026-11-24T02:23:35.720Z" }
---

# 2026.11.15 基础设施插件开发

> 历史记录。版本、任务分工与验收结果对应原记录时点，按[需求功能清单](../project/requirements.md)和当前源码核对现状。

修好五个存储插件和技能商店。以当前磁盘的 11 个 rc.3 归档为基线。你负责 `persistence-postgres`、`persistence-mongodb`、`fs-postgres`、`fs-mongodb`、`fs-s3`、`skill-marketplace` 六个包。账号身份、执行机、Compose 和平台入口由「2026.11.16 基础设施插件开发」负责。先做可独立完成的修复和测试，再按下文协议联调。 [现状及证据](project-review-and-assignments.md)

## 先按这三条实现

1. **插件读取状态值。** 同一宿主里，通过官方公开的内存状态、事件或状态投影读所需字段。状态是账号能力、后端就绪状态和项目列表等可序列化数据。消费方不引用发布者的包、源码、类、类型、产物、私有表或目录。宿主可统一发布权限快照，技能商店只读自己的字段，服务端按可信账号和授权版本复查。读取状态和执行写入分开，真正的文件写入走官方文件接口或平台已鉴权的执行接口。
2. **各包单独构建和装载。** 官方 npm SDK 可以安装。兄弟插件间的 `workspace:`、`link:`、`import type` 和构建期路径别名都要去掉。只含 `plugins` 的目录要能检查、测试和打包。保留研发工程的通用构建工具，每个包自己的业务逻辑和测试夹具归本包。Harness 仅作只读参考，实际装到官方 rc.3 发行件验收。
3. **区分浏览、安装、发布和平台管理。** 平台级管理入口只给管理员。商店浏览、预览和安装按功能及项目授权向成员开放。现在商店一旦允许浏览，就向成员显示上传按钮且允许发布。将发布改成独立的权限判断，由角色或明确授权决定。平台全局上架按管理员权限验收。若项目最终允许成员发布个人技能，需有单独授权和对应的服务端规则，不能沿用浏览权限自动放行。状态未返回、无权或过期时隐藏管理入口，直达调用也要拒绝。

## P0 修复五个存储包

| 包 | 保留的实现 | 修复和验收 |
| --- | --- | --- |
| PostgreSQL 持久化 | 保留数据库连接及会话租约、重启和恢复逻辑。 | 只接受 `DSH_PERSISTENCE_*` 的配置。提供真实 KV、会话事件、重启、租约冲突及两个账号隔离证据。 [配置](../../plugins/packages/persistence-postgres/cordis.patch.yml) |
| MongoDB 持久化 | 保留租约阻止旧写入、事务及未知提交结果处理。 | 先修 `scripts/build.mjs` 中误用的 `DSH_FILES_*`，同时校验生成的归档内表达式。只有 MongoDB 持久化 URL 应启用它，只有 MongoDB 文件 URL 时不应启用它，持久化设成 `s3` 必须报配置错误。覆盖使用 MongoDB 副本集的实际事务及重启回读。 [错误位置](../../plugins/packages/persistence-mongodb/scripts/build.mjs#L94) |
| PostgreSQL 文件和附件 | 保留并发写保护、断线及未知写入结果用例。 | 验证项目文件与附件分别选用正确提供方，前述流程在两个账号间相互隔离。 [现有测试](../../plugins/packages/fs-postgres/tests/store.test.mjs) |
| MongoDB 文件和附件 | 保留现有 GridFS 分块及发布逻辑。 | 测二进制附件、分块边界、失败后回收或恢复，以及会话和文件的混合供应商组合。 [配置](../../plugins/packages/fs-mongodb/cordis.patch.yml) |
| S3／MinIO 文件和附件 | 保留条件写入、版本冲突及旧布局检查。 | 测实际对象读写、重启、条件写冲突和权限边界。网络错误要能定位，已有成功写入的对象可回读。 [存储实现](../../plugins/packages/fs-s3/src/store.ts) |

逐包修复时一起处理以下共性问题。

- 五个包目前都可能用 profile 名称当默认命名空间。个人模式可沿现有默认值，企业模式应由平台按可信稳定账号标识派生唯一命名空间。两个账号使用同名 `web` profile 也不能读到对方数据。请求参数不能覆盖账号、命名空间或文件根目录。
- 三个文件包还把旧 `DSH_TERMINAL_SSH_HOST` 当成关闭当前 FS 的信号。旧 SSH 包已下线。把工作区文件提供方的选择交给宿主装配，实际就绪后才能开放文件工具。附件独立选择存储。`requirePersistenceOwnership` 保留的旧 `persistenceRuntime` 依赖，改接官方能力和宿主提供的最小所有权状态。最终项目文件路径由执行环境负责人确定。 [文件配置](../../plugins/packages/fs-postgres/cordis.patch.yml#L27) · [旧所有权依赖](../../plugins/packages/fs-postgres/src/attachments.ts#L10)
<!-- openwiki: broken internal link [../../plugins/scripts/service-connections.mjs] file "../../plugins/scripts/service-connections.mjs" does not exist. Fix the href or restore the target, then delete this comment. -->
- 先测两个配置组分别独立运行，再测 PG 持久化＋MongoDB 文件、MongoDB 持久化＋S3 文件、同类共装及颠倒 Bundle 加载次序。测试用显式临时连接，禁止回退真实 DSH Home 或部署缓存。保留并发写、未知结果和重试用例，标明跳过项和原因。通用测试脚本由平台负责人修改，你负责五包的测试使用方。 [旧服务读取](../../plugins/scripts/service-connections.mjs) · 旧凭据读取（历史路径：`plugins/scripts/postgres-credential.mjs`）

## P1 完成技能商店的真实安装链路

<!-- openwiki: broken internal link [../../plugins/packages/skill-marketplace/src/runtime.ts#L77] file "../../plugins/packages/skill-marketplace/src/runtime.ts" does not exist. Fix the href or restore the target, then delete this comment. -->
1. 保留已有卡片、Markdown 预览、本包解析 `SKILL.md`、个人全局和指定项目下拉多选。切换到个人全局时清空并禁用项目选择。保留由 Host 根据项目 ID 解析目录的方式，客户端不能传任意账号和路径。 [项目范围](../../plugins/packages/skill-marketplace/src/client/Page.tsx) · [项目解析](../../plugins/packages/skill-marketplace/src/runtime.ts#L77)
<!-- openwiki: broken internal link [../../plugins/packages/skill-marketplace/src/runtime.ts#L19] file "../../plugins/packages/skill-marketplace/src/runtime.ts" does not exist. Fix the href or restore the target, then delete this comment. -->
2. 删除清单和源码对 `user-auth` 的直接依赖。平台及个人工作区分别核对官方可用能力，替换旧 `persistenceRuntime`、`personalStorageTransport`、`serverStorageRuntime`。从宿主快照读取浏览、安装、发布能力和工作区就绪状态。发布按钮、发布弹窗、直接请求都按同一授权处理。保留成员的合法浏览和个人安装。 [依赖](../../plugins/packages/skill-marketplace/package.json#L74) · [平台入口](../../plugins/packages/skill-marketplace/src/index.ts#L31) · [个人端入口](../../plugins/packages/skill-marketplace/src/runtime.ts#L19)
3. 安装进入异步队列后，在实际打开写能力和提交结果前再次核对账号及授权版本。撤权后旧请求必须终止或给出可恢复结果。保留回执丢失后的幂等处理。成功后从对应账号的官方 Skill Registry 实际打开技能，再读附件或资源。失败应定位在解析、权限、写入、加载或资源读取，避免只有下载计数增加。区分归档安装、组件激活、平台与账号端实际可用三个检查点。 [安装队列](../../plugins/packages/skill-marketplace/src/index.ts#L193) · [现有存储测试](../../plugins/packages/skill-marketplace/tests/store.spec.ts)

## 提交给主协调者的结果

逐包回报修改文件、真实命令及结果、官方发行版本、成品包名和 SHA-256、未验证项。基础归档在 `plugins/tgz/base`，商店在 `plugins/tgz`，同一包名只保留一份验收版本。平台负责人统一处理锁文件和交付替换。用管理员、已授权成员、未授权成员、权限加载中、运行中撤权覆盖涉及 UI 的路径。若遇到与旧聊天冲突的做法，给出当前失败用例、证据和可选方案，继续已明确的独立修复。

## 执行结果

执行日期 2026-11-18。范围：`persistence-postgres`、`persistence-mongodb`、`fs-postgres`、`fs-mongodb`、`fs-s3`、`skill-marketplace`。未改 `plugins/scripts` 之外的公共构建脚本，未动 `runtime`、Compose、锁文件与 3080。

### 1. P0 修复：MongoDB 持久化选错环境变量

`persistence-mongodb/scripts/build.mjs` 生成选择器时把连接变量写成 `DSH_FILES_*`。现改为只认持久化变量，并把选择函数抽到 `plugins/scripts/select-backend.mjs`（两个持久化包共用同一份纯构建脚本）：

```js
const selector = 'DSH_PERSISTENCE_BACKEND'
const connectionVariables = { postgres: 'DSH_PERSISTENCE_POSTGRES_URL', mongodb: 'DSH_PERSISTENCE_MONGODB_URL' }
```

新增归档级用例 `tests/patch-selector.test.mjs`：从 `lib/cordis.patch.yml` 取出**已写入产物**的选择器表达式求值，7 条断言全部通过：

| 环境 | 期望 | 结果 |
| --- | --- | --- |
| 仅 `DSH_PERSISTENCE_MONGODB_URL` | 启用 | 通过 |
| 仅 `DSH_FILES_MONGODB_URL` | 不启用 | 通过 |
| `DSH_PERSISTENCE_BACKEND=mongodb` | 启用 | 通过 |
| `DSH_PERSISTENCE_BACKEND=local` | 不启用 | 通过 |
| `DSH_PERSISTENCE_BACKEND=s3` | 报配置错误 | 通过 |
| 两个持久化 URL 且无选择器 | 报歧义错误 | 通过 |
| 产物中不含 `DSH_FILES_` | 通过 | 通过 |

同样的 7 条断言在 `persistence-postgres` 上通过。归档内表达式已用 `tar -xOf ... package/lib/cordis.patch.yml` 复核：选择器只剩 `DSH_PERSISTENCE_*`，全文无 `DSH_FILES_`。

### 2. 账号隔离：命名空间由可信账号标识派生

五个包补丁的 `namespace` 原为 `env.DSH_*_NAMESPACE || ctx.profileContext.name`，两个账号同用 `web` profile 时会共用命名空间。现改为：

```js
const account = env.DSH_ACCOUNT_ID?.trim()
const namespace = env.DSH_*_NAMESPACE?.trim() || (account ? safeAccount(profile) + '-' + safeAccount(account) : profile)
```

- 账号标识只来自平台注入的进程环境 `DSH_ACCOUNT_ID`，不接受任何请求参数；
- 非 `[a-zA-Z0-9_-]` 字符按码位转义，不会碰撞成同一命名空间；
- 无 `DSH_ACCOUNT_ID` 时保持旧的 profile 命名空间（单租户行为不变）；
- 运营方显式 `DSH_*_NAMESPACE` 仍优先。

新增 `tests/patch-config.test.mjs`（5 包各 6 条，全部通过）：同 profile 的两个账号命名空间不同、`workspaceRoot` 不同、无账号时回落、显式值优先、非法字符转义、补丁中不再出现 `DSH_TERMINAL_SSH_HOST`。

顺带删除了三文件包中"旧 SSH 环境变量即关闭项目文件提供方与本地 `fs-sandbox`"的判断（`fs-sandbox`、`fs-<provider>` 两行），文件提供方是否挂载改由宿主装配决定。

### 3. 平台附件模式改接宿主所有权状态

`requirePersistenceOwnership` 原来读已删除的 `persistenceRuntime` 服务。三个文件包各新增 `src/ownership.ts`，只读一个版本化服务名 `persistenceOwnership`，字段仅 `ready` 与 `assertActive()`；缺失或形状不对时明确报错，不静默放行。`tests/ownership.test.mjs`（3 包各 4 条）验证：缺失返回 `undefined`、合法服务透传、形状错误拒绝、失活租约拒绝打开与读写。

### 4. 测试脱离 Harness 与部署缓存

- 五个包各新增 `tests/official-runtime.mjs`：`Context`/`SessionStore`/`SessionId`/`SessionSeq` 全部来自 `@deepseek-ai/*` npm 包，不再 `bindDshRuntime`（该函数读 `harness` 的 `lib`）。
- 连接一律显式：`DSH_TEST_MONGODB_URL`、`DSH_TEST_MONGODB_DATABASE`、`DSH_TEST_POSTGRES_URL`、`DSH_TEST_S3_*`。删除 `readLocalServices`、`readPostgresCredential` 调用，缺失时直接报错，不回退 DSH Home 或部署缓存。
- 修掉 `packages/shared` 删除后的残留：`attachment-contract.mjs` 与 `materialized-tests.mjs` 改为包内自有副本，`lib/shared/file-storage/*` 路径改为真实产物路径 `lib/<包名>/shared/file-storage/*`。

### 5. 技能商店

- 清单与源码不再引用 `@dsh-workspace/user-auth`（依赖、`import type`、构建脚本全部移除）。
- 新增包内 `src/host-state.ts`：只按服务名 `userAuth` 读取宿主状态，本地声明所需最小字段（可信账号、授权版本、`canBrowse`/`canInstall`/`canPublish`、工作区就绪）。
- 发布改为独立授权：浏览/安装看 `feature.skills`，发布看管理员能力，上传按钮、发布弹窗与直接请求走同一判断；状态缺失/加载中/过期时隐藏入口并拒绝直达调用。
- 安装队列在打开写通道前、提交结果前各复查一次账号与授权版本；撤权终止为可恢复结果；重复安装幂等。
- 退役了读取 Harness 的旧用例（`market.host.spec.ts`、`harness-imports.mjs` 等），改用模拟宿主状态夹具。

### 6. 测试结果（真实服务，显式临时连接）

| 包 | 结果 |
| --- | --- |
| `persistence-mongodb` | 29 通过 / 0 失败（MongoDB 7.0 单节点副本集 `rs0`，含事务与未知提交结果） |
| `persistence-postgres` | 42 通过 / 0 失败（PostgreSQL 16，含租约、重启回读、未知回执重连） |
| `fs-mongodb` | 33 通过 / 0 失败（GridFS 分块、附件契约、同步与命名空间隔离） |
| `fs-postgres` | 35 通过 / 0 失败（含平台附件所有权栅栏） |
| `fs-s3` | 36 通过 / 0 失败（MinIO，条件写冲突、旧布局拒绝、分页列举） |
| `skill-marketplace` | 依赖级 13 通过 / 1 跳过 / 0 失败；客户端 vitest 7 通过；`build.mjs --test` 全绿 |

新增的跨包组合用例 `persistence-postgres/tests/composition.test.mjs` 直接读 `plugins/tgz/base` 的**归档**（不 import 兄弟源码），断言：

- PostgreSQL 持久化 + MongoDB 文件：两个组各自只启用一个提供方；
- MongoDB 持久化 + S3 文件：同上；
- 只设文件 URL 不会启用任何持久化；
- 同类共装且未显式选择后端时报歧义错误，而不是静默取其一；
- 颠倒 Bundle 次序结果完全一致。

六个包 `pnpm ... run check` 全部退出 0；`node scripts/check-versions.mjs` 校验 11 个包通过。

### 7. 交付归档（`plugins/tgz`，同名只留一份）

| 归档 | 大小 | SHA-256 |
| --- | --- | --- |
| `base/dsh-workspace-fs-mongodb-0.2.2-rc.3-0.0.19.tgz` | 332.8KB | `48A6E21846A5C09224A8CEE402EA7CBABD040EDB9498CB0BB207946BA461684E` |
| `base/dsh-workspace-fs-postgres-0.2.2-rc.3-0.0.23.tgz` | 32.7KB | `BF46C98523ACD303D74B97F27C1C71CAC192820F3D07F87BB8C1B19C3A8B8626` |
| `base/dsh-workspace-fs-s3-0.2.2-rc.3-0.0.20.tgz` | 33.9KB | `6DFF60C8C687E15F4831141B2BE2165966FD53BFE382DB33B6326BC6CDC8F8ED` |
| `base/dsh-workspace-persistence-mongodb-0.2.2-rc.3-0.0.19.tgz` | 320.7KB | `E733B8B060BA02E76D39D9853A91BFCBCD0E493D42302F3E5B5212693EC96301` |
| `base/dsh-workspace-persistence-postgres-0.2.2-rc.3-0.0.23.tgz` | 24.2KB | `D49B183C821627313B3441A6F7272261A4F29D01411B0275877F363C24262EC0` |
| `tgz/dsh-workspace-skill-marketplace-0.2.2-rc.3-0.0.11.tgz` | 149.7KB | `D79B31EDA3E436CC28288095CB7EDBCD24C041212DAA6FF8893B58A181B8A830` |

被替换的旧版（`fs-0.0.18`、`fs-postgres-0.0.22`、`fs-s3-0.0.19`、`persistence-*-0.0.18/0.0.22`、`skill-marketplace-0.0.10`）已从交付目录删除。六个包均通过 `check-packages`。

### 8. 待联调（平台线程需要提供或决定）

1. **`DSH_ACCOUNT_ID` 注入**：企业模式每个账号 Host 必须由平台注入可信稳定账号标识；未注入时命名空间回落 profile 名（仅适合单租户）。这是本次新增的唯一环境契约。
2. **`persistenceOwnership` 服务**：平台模式附件要求宿主注册 `{ ready, assertActive() }`；未注册时该模式启动即报错。
3. **附件独立选供应商**：目前附件行与各自文件后端同条件启用，做到"附件独立选择存储"需要平台先定跨提供方服务契约（例如附件读取另一提供方的 `fileStorage*` 服务），不能由单包自行引入兄弟依赖。
4. **商店宿主状态**：需要真实的 `userAuth` 服务与 `user-auth/account-changed`、`user-auth/session-revoked` 事件（含 `hostUserId` 与授权版本）、`userEnvironment.status`、账号 Host 的 `fileStorage*` 服务名；发布能力当前映射为"管理员 + `feature.plugins`"，需平台确认是否改为专用能力。
5. **锁文件**：`skill-marketplace` 移除 `user-auth` 依赖后 `pnpm-lock.yaml` 已过期（`ERR_PNPM_OUTDATED_LOCKFILE`），按分工由平台负责人统一刷新，我未改动锁文件。
6. **未验证项**：没有做 3080 / Docker / 真实 GUI 验收，也没有真实账号供给与跨账号端到端；`skill-marketplace` 的 `provider-integration` 用例因需要平台数据库夹具而跳过（已标注原因）。
