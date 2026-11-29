---
type: overview
title: DSH 项目导航与开发起点
description: 企业 DSH 工作空间的知识入口，按问题导航到身份隔离、插件交付、启动部署和知识库维护，并提示当前验收边界。
tags: [dsh, overview, onboarding, navigation]
verified:
  - by: openwiki/0.9.0
    at: 2026-11-24T08:26:28.237Z
sources:
  - id: openwiki-source-8037e2358a2c4f9b2c722a11
    resource: repo://AGENTS.md
  - id: openwiki-source-bb1816829d503d7d7815a37b
    resource: repo://plugins/HARNESS-DEPENDENCY.md
  - id: openwiki-source-3e4594bbadf9d0d401c4721b
    resource: repo://plugins/package.json
  - id: openwiki-source-78aaddc64b808c284c3fc5c8
    resource: repo://plugins/README.md
generated: { by: "codex", at: "2026-11-24T08:26:28.237Z" }
---

# DSH 项目导航与开发起点

## 先确定研究哪一层

本工作空间把官方 DeepSeek Harness 与企业自研插件分开维护。官方源码在独立的 `harness` 仓库，只读参考提交为 `39163dd30f70`。运行验收使用官方 npm `0.2.2-rc.3`，其发行标签提交为 `38a6a5c965aa`。自研插件在 `plugins/packages`，通过官方 Profile 和 Bundle 装配。 [发行与验收基线](project/requirements.md#基线与源码改动边界)

新的根目录本地 Git 仓库用于项目级版本识别和 OpenWiki。根仓库忽略独立的 `harness`、依赖、缓存与真实配置；此次初始化没有提交或上传代码。旧 README 中将 `plugins` 描述为独立 Git 项目的语句已经不能用于判断当前 Git 归属。

知识库主要覆盖自研插件和企业集成。开发按全新项目处理，使用当期插件和空白测试数据。界面验收覆盖自研插件可维护的页面和控件，官方样式与布局随官方发行。 [插件开发规则](project/plugin-development-rules.md)

## 按问题阅读

| 需要解决的问题 | 从这里开始 |
| --- | --- |
| 注册、成员权限、撤权、账号到个人 Host 的映射 | [账号、个人 Host 与执行隔离](architecture/identity-and-execution.md) |
| 开发插件、检查版本、打包归档 | [自研插件工作区说明](../plugins/README.md) |
| 查旧启动与容器方案的历史记录 | [开发入口、容器部署与验收边界](operations/development-and-deployment.md) |
| 查功能需求、兼容性和验收口径 | [需求功能清单](project/requirements.md) |
| 查自研插件的协作边界与交付规则 | [插件开发规则](project/plugin-development-rules.md) |
| 查历次交接、项目审核和开发记录 | [历史记录](history/index.md) |
| 检索项目知识、刷新页面、了解排除范围和来源依据 | [知识库的检索、更新与边界](workflows/wiki-maintenance.md) |

## 常用源码入口

认证与个人设置从 `plugins/packages/user-auth` 查起，Linux 身份、工作区及按账号授权的 SSH 执行从 `user-environment` 查起。业务与会话持久化由 `persistence-postgres` / `persistence-mongodb` 承担，文件与附件由 `fs-postgres` / `fs-mongodb` / `fs-s3` 承担。模型、技能商店、轨迹、插件管理及提示词优化分别由相应自研插件提供。

`plugins/package.json` 定义插件工程的检查、测试、构建与归档命令。各插件的 `package.json` 和 `cordis.patch.yml` 定义公开导出与 Bundle。旧 `runtime/` 已移除，现有 `deploy/` 文档用于追溯旧启动链。本地启动、Docker 启动及前后端部署另行确认。

## 开发与验收时的约束

功能需求、兼容性和验收范围维护在[需求功能清单](project/requirements.md)。官方源码保持原样，缺少扩展接口时先核对独立实现与上游建议，旧 Excel 台账不再生成。知识库中的证据有助于追踪实现，但代码、构建归档与运行版本需要分别核对。

本轮集成验收使用独立官方 DSH Profile、测试账号与空白数据。配置检查、组件测试、归档校验和原版联测分别记录。新部署的共享联调端口约定为 3080，公共安装、产物及重启由主服务协调。

Android / iOS 是已确认的企业内部独立软件方向，目前只记录产品要求，没有因此创建移动项目或实施客户端。桌面执行位置在旧说明与新需求之间存在差异，修改前应核对最新需求与实际实现，详见[执行边界](architecture/identity-and-execution.md#当前边界与待验收项)。

## 如何使用这份知识

按当前问题检索，阅读相关章节，再回到源码验证重要结论。修改系统行为后更新对应知识页和源码依据。OpenWiki 的索引、Claims 与完成记录由工具维护；具体流程见[知识库维护](workflows/wiki-maintenance.md)。
