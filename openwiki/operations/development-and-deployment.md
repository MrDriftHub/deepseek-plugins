---
type: operations
title: 开发入口、容器部署与验收边界
description: 解释 Web 启动委派、配置格式检查与实际连接验证的区别，以及独立开发实例和正式 3080 发布的边界。
tags: [deployment, configuration, development, docker, validation]
verified:
  - by: openwiki/0.9.0
    at: 2026-11-25T02:13:45.573Z
sources:
  - id: openwiki-source-4a1057c94518305e0c897183
    resource: repo://deploy/%E6%9C%AC%E5%9C%B0%E5%BC%80%E5%8F%91%E5%90%AF%E5%8A%A8.md
  - id: openwiki-source-1a0d8a98db0ff747dfbee636
    resource: repo://deploy/docker/Dockerfile
  - id: openwiki-source-9ca7f0ff496b027622f30668
    resource: repo://deploy/server.ps1
  - id: openwiki-source-0bc10ac18ae117fcc6342194
    resource: repo://dev.ps1
  - id: openwiki-source-363c5c8e08c6d3c87d966098
    resource: repo://plugins/packages/user-auth/src/native-access.ts
  - id: openwiki-source-21e49034e5f280c6fe884d96
    resource: repo://plugins/packages/user-environment/src/windows-ssh.ts
  - id: openwiki-source-4f3fdd841ef10a27e311d1f9
    resource: repo://plugins/packages/user-environment/src/workspace-execution.ts
generated: { by: "codex", at: "2026-11-25T02:13:45.573Z" }
---

# 开发入口、容器部署与验收边界

## Windows 原生启动 3080

使用 Windows Node.js 启动原版 DSH `0.2.2-rc.3` 和装好基础插件的 `web` Profile。服务在 `127.0.0.1:3080` 监听。独立验收 Profile 使用单独的 PostgreSQL schema。CMD 和 PowerShell 命令见[本地开发启动](../../deploy/本地开发启动.md)。

Windows 启动时，`user-environment` 从部署配置读取 SSH 别名、可信主机密钥指纹和身份文件引用，再在账号作用域内通过 SSH 连接 Debian helper。Windows 适配器打开 Debian 的 Unix 套接字通道，沿用 helper 的版本、摘要和单条数据流认证。Linux 和 macOS 采用原版 SSH 连接组件。[部署配置](../../deploy/.env.example) · [账号执行配置](../../plugins/packages/user-environment/src/workspace-execution.ts)

## 会话终端授权与验收

`user-auth` 从已认证账号的会话归属生成终端权限。账号执行作用域和终端控制器就绪后，账号只能打开、读取、操作或关闭自己会话的终端。平台管理员也使用同样的归属判断。撤权或服务卸载后更新访问快照。[终端访问策略](../../plugins/packages/user-auth/src/native-access.ts)

实测要区分 Windows 服务就绪、账号成功登录和 Debian 终端可用。验证两个账号的实际 Unix 身份、工作目录、终端读写和跨账号拒绝，再核对重启后会话回读。公共构建、安装、配置应用和重启均进入主服务协调队列。测试使用独立 Profile 和数据库 schema，真实密钥、运行数据和截图留在验收环境。

## 历史 PowerShell 与容器入口

旧 `dev.ps1` Web 路径委派 `deploy/server.ps1`。这份旧脚本要求显式独立端口，并把参数传给已退役的 `runtime/server/launch.mjs`。当前本地联调使用上面的 Windows 原版入口。

旧 `deploy/docker/Dockerfile` 描述了 Node 24 Debian slim 镜像，以 `node` 用户调用 `--packaged-web` 启动器，使用 `/var/lib/dsh` 并声明 3080。旧部署方案分开挂载发行目录、平台状态卷和 SSH 密钥。实际容器的镜像、挂载和插件版本由部署清单和运行实例核对。

执行隔离见[账号与个人 Host](../architecture/identity-and-execution.md)，包来源见[插件交付](../workflows/plugin-delivery.md)。
