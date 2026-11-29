---
type: workflow
title: 插件开发、版本与升级交付
description: 说明独立插件如何通过版本检查、构建归档和官方装配交付，并区分归档校验与运行中验收。
tags: [plugins, compatibility, packaging, upgrades, testing]
verified:
  - by: openwiki/0.9.0
    at: 2026-11-20T08:38:56.004Z
sources:
  - id: openwiki-source-8037e2358a2c4f9b2c722a11
    resource: repo://AGENTS.md
  - id: openwiki-source-3e4594bbadf9d0d401c4721b
    resource: repo://plugins/package.json
  - id: openwiki-source-1d0714a632ad3cfa85537665
    resource: repo://plugins/scripts/check-versions.mjs
  - id: openwiki-source-923e02a8af1a4f86d66f14f1
    resource: repo://plugins/scripts/package-archive.mjs
generated: { by: "codex", at: "2026-11-20T08:38:56.004Z" }
---

# 插件开发、版本与升级交付

## 开发边界与接入方式

自研插件源码归属 `plugins/packages`，运行时装配归属 `runtime`。当前策略保持官方 `harness` 源码原样，通过公开 Cordis 服务、Bundle、profile、客户端插槽及独立部署接入。官方基线、功能需求与迁移验收统一记录在[需求功能清单](../project/requirements.md)。开发前阅读[插件开发规则](../project/plugin-development-rules.md)。旧 Excel 台账流程已停止。

`package.json` 的 `exports` 决定公开模块边界，`dsh.bundle` 指向装配 patch，`dsh.client` 描述浏览器入口。以技能商店为例，其平台部分通过 `skillMarket` Cordis 服务消费官方存储能力；浏览器界面和账号运行时通过各自入口接入。设计新依赖时先检查实际包导出、peer 版本和服务提供者，不依赖另一个包的私有文件或官方工作树里的构建产物。

Web 与 Desktop 能否复用由宿主能力决定。浏览器界面与通用 Host 插件具备复用路径；Electron、原生窗口和本机执行相关能力仍须单独核对客户端支持，不能仅凭同一 `.tgz` 推断所有平台可运行。

## 版本检查与交付路径

插件根 `package.json` 将 `check`、`test`、`build` 和 `pack` 先串到版本校验。`check-versions.mjs` 检查每个可打包插件的纯文本 `version` 与 manifest 相同，版本形如 `<DSH版本>-<插件三段版本>`，所标 DSH 版本必须落入 `engines.dsh`，并要求版本文件进入归档及公开导出。

`pack` 先把归档放入 `plugins/.cache/packages`。`package-archive.mjs` 优先从 `plugins/tgz` 或 `plugins/tgz/base` 解析最终交付包，两个位置存在同名归档时拒绝，再回退到缓存。这只证明同名文件不重复；“每个包名只保留一个当前版本”还要按整个交付目录核对。

从工作空间根目录可按目标使用现有入口：

```powershell
.\plugins\dev.ps1 -Action check
.\plugins\dev.ps1 -Action test
.\plugins\dev.ps1 -Action build -Plugin skill-marketplace
```

这些命令的作用与代价不同，尤其构建、安装和打包会改写公共产物，实际执行前应进入项目协调队列。知识库生成只读取这些入口，没有执行它们。

## 归档校验与运行验证

`check-packages.mjs` 读取归档内容，比较版本、公开导出目标、Bundle 资源与浏览器入口；检查运行时相对导入可解析，并拒绝夹带依赖目录、配置和缓存。归档校验能发现缺文件或打包错误，不能证明登录、权限隔离、持久化及 UI 已经在当前 3080 生效。

正式交付记录应包含包名、完整版本、归档摘要、官方基线和验证范围。新包验证后才清理旧交付包及过期缓存；历史真实数据和旧 profile 按原环境归属保留。服务安装、配置与重启见[部署边界](../operations/development-and-deployment.md)。

## 官方升级时如何移植

先记录新官方版本与提交，核对公开接口变化，再在独立环境安装自研包并验证依赖、权限、数据回读及失败恢复。若缺少公开接口，先研究独立实现和上游接口建议，并把限制写回需求清单，不能直接把旧源码补丁当成新版本已兼容。

知识库用于定位系统行为和证据；功能完成状态仍以需求清单及真实环境验收为准。更新文档的方法见[知识库维护](wiki-maintenance.md)。
