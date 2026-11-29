---
type: workflow
title: 项目知识库的检索、更新与边界
description: 说明全局 OpenWiki 与本项目知识文件的归属、按需检索方式，以及带源码依据的更新和敏感数据排除规则。
tags: [openwiki, documentation, retrieval, provenance, maintenance]
verified:
  - by: openwiki/0.9.0
    at: 2026-11-20T08:38:56.004Z
sources:
  - id: openwiki-source-e119253b3c3737247dc63f2a
    resource: repo://.openwikiignore
  - id: openwiki-source-8037e2358a2c4f9b2c722a11
    resource: repo://AGENTS.md
generated: { by: "codex", at: "2026-11-20T08:38:56.004Z" }
---

# 项目知识库的检索、更新与边界

## 工具与项目文件分别保存

OpenWiki 程序在当前开发机全局安装，项目根目录保留独立 Git 仓库、项目级 Codex 接入配置和 `openwiki/` 知识文件。项目范围由 `openwiki/INSTRUCTIONS.md` 描述，输入排除规则由根目录 `.openwikiignore` 定义。

此接入用于开发时理解和维护 DSH 项目。它没有自动成为 DSH 聊天内的业务插件、企业知识服务或新的 3080 页面；那些交付需要另外确定公开接入接口及权限范围。首次配置后重新打开项目或重启 Codex，使项目级工具配置被加载；无需为此重启 DSH 服务。

## 什么时候检索

根 `AGENTS.md` 的 OpenWiki 管理段约定按需使用知识库：用户请求、架构或依赖行为不清楚、查源码后仍存在关键疑问时再检索，不在每次任务开始时预读整库。

在已加载的 Codex 会话中，可以直接要求“查一下 OpenWiki，个人 Host 如何隔离账号”。工具先使用 `openwiki_search` 定位相关章节，再使用 `openwiki_read` 读取所需完整章节和可选来源依据。工具尚未加载时，可以从[项目导航](../quickstart.md)进入 Markdown 页面。

知识库是上下文材料。重要的实现结论仍需核对当前源码与测试，不能把引用存在、工具校验通过或一页文档写完等同于生产功能已验收。

## 如何更新

完成源码或需求调整后，可以要求“根据这次修改更新本项目 OpenWiki”。使用 `update` 生命周期，先确定受影响的系统，再逐页核对并保留准确内容，为新结论提交源码证据，修正或撤销过期结论，最后完成收尾。

只有所有页面提交和 `finish` 成功，才表示一次更新完成。Claims、生成索引、来源版本和运行状态由 OpenWiki 管理，不手工改写这些元数据。更新途中发现源码变化时，重新开始规划并继续队列，不能沿用已经失效的计划。初始化使用的范围说明继续保留，后续不必重新安装全局依赖。

功能与验收记录维护在[需求功能清单](../project/requirements.md)，自研插件遵循[插件开发规则](../project/plugin-development-rules.md)。两份文档由项目成员按当前决定维护。历次交接、项目审核和开发记录可从[历史记录](../history/index.md)查阅，内容对应原记录时点。

## 输入范围与信息保护

本知识库聚焦企业自研集成。`.openwikiignore` 排除独立的官方 `harness`、开发助手配置、缓存、依赖、构建输出和交付归档。研究官方实现时需另行直接核对其独立仓库及版本，当前知识库不覆盖其完整内部架构。

真实环境变量文件、私钥、证书、日志、数据库和运行数据均排除，配置示例可作为文档输入。排除规则不能替代日常凭据管理，不应把真实秘密复制到被纳入的源码或 Markdown 中。

初始化可能由官方工具生成 GitHub 更新工作流模板；本地仓库本身没有远端执行能力。不能仅因为模板存在就认为定时刷新已运行，实际维护以完成的更新记录为准。

插件变更与升级移植见[插件交付流程](plugin-delivery.md)，系统责任见[账号隔离](../architecture/identity-and-execution.md)。
