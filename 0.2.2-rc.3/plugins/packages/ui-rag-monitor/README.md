# RAG 监测

独立的可选 Web 插件。先在同一 Web Profile 安装并启用对应版本的 `dsh-plugin-ui-rag` 和账号服务，再安装 `dsh-plugin-ui-rag-monitor`。只通过公开的 `rag.retrieval.v1`、槽位和事件接入。停用监测插件不会改变索引、检索或读取流程。

## 使用

- 管理员从「知识库 → 监测」看全局汇总。需要已登录的管理员身份和 `platform.settings.read` 权限。
- 库所有者从「知识库 → 打开库 → 监测」看本库。管理员也只能在有读取权的库打开库内视图。普通公共库读者不可查看。所有入口均要求 `system.self.access`。
- 在检索、索引、读取之间切换，选择近一小时、近一天或近七天。按状态筛选表格，点击一行或使用详情按钮查看阶段、耗时和请求 ID。点「刷新」更新数据。
- 只统计安装启用后收到的完成事件。多库检索、未确定归属的失败仅在全局展示，不对每个库重复计数。读取指聊天工具 `rag_read`，网页预览和下载不计入。

## 统计与存储

汇总按类型、时间、库范围计算，不随表格状态筛选变化。成功率等于成功与降级完成的请求数之和除以总请求数，分母含失败和取消。平均耗时和第 95 百分位耗时使用全部记录。没有记录时显示破折号。P95 取耗时升序第 `ceil(0.95 × 数量)` 项。每次索引尝试单独计数，零命中的正常检索仍计为成功。

Host 订阅 `rag/search-finished`、`rag/index-finished` 和 `rag/read-finished`。仅保存请求 ID、库 ID、时间、状态、阶段、计数、耗时、来源和有限的配置参数。不会保存问题、正文、账号、文件名、文档 ID、路径、原始报错、密钥或模型地址。仅返回展示所需的指标，库 ID 不会随记录返回。

通过当前 Profile 的 `storageDomain` 存储，独立域为 `ui_rag_monitor`。每批最多 100 条，最多 100 批，查询上限为最近 7 天。每小时清理过期记录。接收后先在内存中可见，再合并写入，正常停止时刷盘。异常中断可能丢失未写入事件。事件不重放，记录适合运行排查，不能作为完整审计凭证。

## 只读查询

`GET /api/ui-rag-monitor/events` 使用当前会话。可选参数为 `libraryId`、`kind`（search、index、read）、`window`（1h、24h、7d）、`status`（all、success、degraded、failed、cancelled）、`page` 和 `pageSize`（1 至 100）。默认全局检索、近 24 小时、全部状态、第 1 页、每页 20 条。返回 `summary`、`events`、筛选后的 `total`、`page` 和 `pageSize`。每次库内查询均通过公开服务核对权限。

## 构建

在当前版本的 `plugins` 下运行 `pnpm --filter dsh-plugin-ui-rag-monitor run check` 和 `pnpm --filter dsh-plugin-ui-rag-monitor run pack`。从 `.cache/packages/` 取得候选包。
