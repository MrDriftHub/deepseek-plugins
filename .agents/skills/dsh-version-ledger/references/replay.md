# 按修改序号移植到新版

官方升级、功能移植或导出补丁时读取；遵循SKILL.md的单一台账、原文快照和目录排除规则。

1. 使用list查看序号、目的、功能和文件，选出完整修改及其依赖。无需建立功能ID。

   ```powershell
   $ledger = '.\.agents\skills\dsh-version-ledger\scripts\ledger.ps1'
   & $ledger list
   & $ledger export --rows '1-3,7'
   ```

   --rows指“修改记录”表第一列序号，不是Excel物理行，也不是概览的文件序号；多段代码自动完整包含。可加--project harness。台账仅含官方基线到当前harness的最终差异，不回放中间过程，不使用整理前旧序号。
2. 保留旧分支和他人未提交工作，在独立升级分支切到明确官方tag/commit并核对版本。台账保持父工作空间唯一iterate.xlsx；外部plugins不在该表范围。用户明确升级基线后，使用consolidate --ref <新官方提交>重建净差异，不再追加baseline过程行。
3. 读取本次新导出包manifest.json和APPLY.md，不复用旧格式缓存包。条目包含来源序号、原/后字节SHA、Git blob、版本及验证。按项目和条目顺序处理；修改目标文件前仍begin。
4. 核验blobs/<SHA256>，以二进制输入git hash-object -w --stdin写入原blob并核对ID，再git apply --check；上下文变化时审查并用git apply --3way --index。冲突时停止适配，不强制覆盖。workspace类文件单独核对，不把父目录误当子项目Git仓库。
5. 检查Cordis服务、Remote方法、配置schema、插件peer/engines、原生依赖和持久化格式；根据功能说明核对前置依赖。独立插件尽量保持独立安装。
6. 运行回归和项目构建检查，finish刷新最终源码差异。新版已原生实现且原文等价的文件会自动从表中消失，不再追加“无需改动”过程行。最后check，报告当前序号、成功、冲突及未验证项。
