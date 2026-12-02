---
name: dsh-version-ledger
description: 维护唯一iterate.xlsx，只展示harness相对明确官方基线的最终源码差异；排除Markdown、plugins项目、过程记录与生成产物；范围内源码修改前保存快照，修改后刷新净差异并校验。
---

# DSH 修改记录与新版移植

唯一台账是工作空间根目录 `iterate.xlsx`，各聊天共用。用户于2026-11-10明确要求：只记录harness项目源码与当前官方版本的最终差异，不记录中间过程，不记录Markdown和整个plugins项目。本规则覆盖旧的逐次追加登记方式。

- 包括harness实现代码、样式/资源、测试及必要的构建、依赖、装配配置。官方源码中名称含plugin的模块仍属于harness，不能据名称排除。
- 排除整个plugins项目、工作空间辅助文件、Markdown、文档及i18n摘要元数据、.agent/.agents、凭据/运行数据、缓存、依赖和构建输出。这些改动不调用begin/finish，也不回填旧过程记录。
- 每个文件只保留一组“官方Git基线原文→当前工作区最终原文”；恢复为官方原文后，该文件从台账消失。官方原文不是修改前工作区快照，二者不能混同。
- “源码差异”每文件一行；“修改记录”保留完整代码，长文件因Excel限制分段，不代表多次修改。移植使用“修改记录”的序号或概览中的“移植序号”；文件序号只用于阅读。

## 修改流程

1. 阅读目标项目的AGENTS.md并确认文件属于上述范围。路径中任意层级的.agent/.agents不计入，包括本技能自身。
2. 修改前对明确的文件列表运行begin，包括预计新增或删除的路径。保存返回批次号。快照取工作区当前原文，不用Git HEAD冒充，也不把别人的既有修改记成本次修改。同一文件不能同时处于两个未完成批次。
3. 修改并验证后执行finish，填写目的、自然语言功能说明、实际验证及兼容影响。工具刷新最终净差异，不在Excel中追加这次操作的过程行；同文件中间版本仅留在原有快照事务中。
4. 结束前check，按当前表报告涉及文件的移植序号及实际Excel行号。整理后序号可能改变，旧历史行号不再权威。写入失败保留快照和原表，不另存台账；不能取消他人的活动批次。

```powershell
$ledger = '.\.agents\skills\dsh-version-ledger\scripts\ledger.ps1'
& $ledger list
& $ledger begin --file harness/packages/client/example/src/index.ts
# 实际修改和验证完成后：
& $ledger finish --batch <batch> --purpose '增加技能管理入口' --feature '侧栏技能管理页面' --verification '实际命令与结果' --compatibility '具体接口与版本影响'
& $ledger check
& $ledger export --rows '1-3,7'
# 仅用户明确要求整体整理或升级官方基线时运行：
& $ledger consolidate --ref <明确的官方提交>
```

运行器使用带openpyxl的Python，优先已有桌面运行时；缺失时通过load_workspace_dependencies定位并设置DSH_LEDGER_PYTHON，不全局安装。正常工作不指定--workspace，它只用于隔离测试或明确的工作空间迁移。init只用于首次创建；migrate-layout仅用于用户明确要求的旧表结构调整，不擅自改写历史。

本工作空间启用net_diff模式，基线在.tools/version-ledger/net-diff.json。consolidate在唯一工作簿内重建最终差异并原子替换，不另建xlsx。旧webpage路径规范为harness；旧事务快照不删除，但其finish不得把历史过程或排除项重新写回Excel。

## 新版加装

读取[按序号移植流程](references/replay.md)。根据功能说明、文件及依赖关系选择完整的相关序号，导出有序补丁。在独立升级分支核对新接口后合并、验证，再以新批次回写同一台账。不要用旧文件整体覆盖新版，不把补丁成功等同功能兼容。

## 数据规则

- 净差异表每文件一组，按规范路径排序；“修改记录”实际Excel行号=序号+1。内部记录/批次标识仅用于分段、幂等和校验，默认隐藏，不是功能ID。
- 原/后代码完整保存，超过30000个UTF-16单位时分段；可拼回校验SHA256。二进制、非UTF8或XML不兼容字节使用明确标记的Base64，不截断。
- 缓存、日志、构建输出、依赖及个人会话不登记；真实密钥、.env和凭据不得复制进台账。整理日期是本轮快照确认时间，不伪称首次修改日期；源码校验不等于重新执行了产品测试。
- 台账用于追溯及生成迁移补丁，Git保留版本历史；检查不实时监控所有手工编辑，接口兼容仍须实际核对。
