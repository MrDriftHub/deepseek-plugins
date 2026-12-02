"""The single workbook is a current source delta, not an edit journal."""
from __future__ import annotations

import difflib
import json
from pathlib import Path
import re
import subprocess
import uuid

from openpyxl import Workbook
from openpyxl.styles import Alignment, Font, PatternFill

POLICY = ".tools/version-ledger/net-diff.json"
OVERVIEW = ["文件序号", "文件", "变更类型", "目的", "功能", "新增行", "删除行", "移植序号", "代码明细Excel行", "整理日期"]


def enabled(root):
    return (root / POLICY).is_file()


def included(value):
    parts = Path(str(value).replace("\\", "/")).parts
    if not parts or parts[0] not in ("harness", "webpage"):
        return False
    lower = [part.casefold() for part in parts]
    if any(part in {".git", ".agent", ".agents", ".cache", ".tools", ".logs", ".codex", ".aws", "node_modules", "__pycache__", ".desktop-build", "coverage", "test-results", "playwright-report"} for part in lower):
        return False
    if len(lower) > 1 and lower[1] in {"docs", "snapshots"}:
        return False
    name = lower[-1]
    if name.endswith((".md", ".markdown", ".mdx", ".i18n.yaml", ".i18n.yml")):
        return False
    if name.startswith(".env") or name in {".credentials.yaml", "iterate.xlsx"}:
        return False
    # These are output directories, except when they are themselves below src.
    if "src" not in lower and any(part in {"lib", "dist", "out", ".vite"} for part in lower[1:-1]):
        return False
    return True


def run_git(repo, *args):
    result = subprocess.run(["git", "-C", str(repo), *args], capture_output=True)
    if result.returncode:
        raise ValueError("Git基线读取失败：" + result.stderr.decode("utf-8", errors="replace").strip())
    return result.stdout


def resolve_ref(root, ref):
    return run_git(root / "harness", "rev-parse", "--verify", ref + "^{commit}").decode().strip()


def baseline_blobs(repo, ref, paths):
    if not paths:
        return {}
    requests = "".join(f"{ref}:{path}\n" for path in paths).encode("utf-8")
    raw = subprocess.run(["git", "-C", str(repo), "cat-file", "--batch"], input=requests, capture_output=True, check=True).stdout
    offset, result = 0, {}
    for path in paths:
        end = raw.index(b"\n", offset)
        header = raw[offset:end]
        offset = end + 1
        if header.endswith(b" missing"):
            result[path] = None
            continue
        _, kind, size = header.split()
        if kind != b"blob":
            raise ValueError(f"基线不是源码文件：{path}")
        count = int(size)
        result[path] = raw[offset:offset + count]
        offset += count + 1
    return result


def collect(root, ref, engine):
    repo = root / "harness"
    paths = set()
    for args in (("diff", "--name-only", "--no-renames", "-z", ref), ("ls-files", "--others", "--exclude-standard", "-z")):
        paths.update(p for p in run_git(repo, *args).decode("utf-8").split("\0") if p)
    paths = sorted(p for p in paths if included("harness/" + p))
    blobs = baseline_blobs(repo, ref, paths)
    modes = {}
    for entry in run_git(repo, "ls-tree", "-r", "-z", ref).split(b"\0"):
        if entry:
            head, path = entry.split(b"\t", 1)
            modes[path.decode("utf-8")] = head.split()[0].decode()
    result = {}
    for path in paths:
        relative = "harness/" + path
        before, after = blobs[path], engine.read_source(root, relative)
        before_mode, after_mode = modes.get(path, "100644"), engine.file_mode(root, relative)
        if before == after and before_mode == after_mode:
            continue
        added = deleted = 0
        old_lines = (before or b"").decode("utf-8", errors="replace").splitlines()
        new_lines = (after or b"").decode("utf-8", errors="replace").splitlines()
        for tag, a, b, c, d in difflib.SequenceMatcher(None, old_lines, new_lines).get_opcodes():
            if tag in ("replace", "delete"):
                deleted += b - a
            if tag in ("replace", "insert"):
                added += d - c
        result[relative] = {"before": before, "after": after, "before_mode": before_mode, "after_mode": after_mode,
                            "added": added, "deleted": deleted}
    return result


def describe(path):
    groups = [
        ("apps/desktop-host/", "桌面执行与服务端接入", "桌面端连接共享服务端并保留本机执行能力"),
        ("apps/desktop/", "桌面客户端与内置插件分发", "统一客户端接入、身份、文件与本机执行及插件载荷"),
        ("apps/web/", "Web交互回归", "验证会话输入、预设选择与统计交互"),
        ("packages/boot/plugin-manager/", "插件构建包上传与安装", "接入插件包上传、校验、安装和相关接口"),
        ("packages/boot/app-boot/", "启动与配置解析", "保持共享服务的配置装配及启动解析一致"),
        ("packages/client/ui-conversation/", "会话输入与布局", "调整输入栏布局、控制项位置、间距与统计承载"),
        ("packages/client/ui-chat/", "对话统计展示", "集中展示上下文、用量、速度及轮次等统计"),
        ("packages/client/ui-entry-customization/", "插件操作菜单", "调整插件安装、上传与创建入口"),
        ("packages/client/ui-plugin-manager/", "插件管理界面", "提供插件构建包上传及安装结果反馈"),
        ("packages/client/ui-agent-preset/", "插件创建入口", "保持创建插件入口与当前菜单交互一致"),
        ("packages/client/ui-model-selection/", "模型选择布局", "统一输入栏模型选择控件的布局和间距"),
        ("packages/client/ui-permission-presets/", "权限选择布局", "统一输入栏权限选择控件的布局和间距"),
        ("packages/client/ui-sidebar/", "侧栏导航与插件操作", "整合插件操作入口并调整侧栏交互"),
        ("packages/client/connection/", "客户端认证与连接", "连接共享服务端并保持外部认证与传输行为"),
        ("packages/host/webserver/", "Web服务与接入", "支持共享服务入口、上传接口与认证接入"),
        ("packages/host/web/", "Web服务装配", "保持共享Web服务的界面和接口装配一致"),
        ("packages/api/terminal-controller/", "终端接口", "接续终端控制与执行环境接口"),
        ("packages/shell/", "Shell执行适配", "接续命令执行与终端运行环境"),
        ("packages/experimental/tool-terminal/", "终端工具适配", "保持终端工具与执行接口兼容"),
    ]
    short = path.removeprefix("harness/")
    for prefix, feature, purpose in groups:
        if short.startswith(prefix):
            if "/tests/" in path or re.search(r"\.(test|spec)\.", path):
                feature += "回归测试"
                purpose = "覆盖" + purpose + "的最终实现"
            return {"目的": purpose, "功能": feature}
    if short.endswith(("package.json", "pnpm-lock.yaml")):
        return {"目的": "使依赖声明与当前源码实现和构建保持一致", "功能": "依赖及构建配置"}
    if short == "dev.ps1":
        return {"目的": "提供当前项目统一开发启动入口", "功能": "开发启动脚本"}
    return {"目的": "保留该模块相对官方基线的当前源码定制", "功能": "项目源码及配套构建适配"}


def summaries(book, engine):
    return {engine.current_relative(Path("."), r["文件"]): {name: r[name] for name in ("目的", "功能", "验证结果", "升级与插件兼容影响")}
            for r in engine.records(book)}


def build_book(root, ref, source, engine, metadata):
    book = Workbook()
    book.remove(book.active)
    overview = book.create_sheet("源码差异")
    engine.style(overview, OVERVIEW)
    for name, headers in (("修改记录", engine.HEADERS), ("版本基线", engine.PROJECT_HEADERS), ("文件基线", engine.FILE_HEADERS)):
        engine.style(book.create_sheet(name), headers)
    stamp = engine.now()
    baseline_manifest = baseline_blobs(root / "harness", ref, ["package.json"])["package.json"]
    baseline_version = json.loads(baseline_manifest).get("version", "未声明") if baseline_manifest else "未声明"
    current = engine.project_info(root, "harness")
    engine.put_row(book["版本基线"], ["harness", "harness/", baseline_version, ref, stamp, "官方源码基线；本表仅保留此基线到当前工作区的最终净差异。"])
    for number, (path, entry) in enumerate(source.items(), 1):
        before, after = entry["before"], entry["after"]
        old, old_format = engine.encode_code(before)
        new, new_format = engine.encode_code(after)
        old_parts, new_parts = engine.chunks(old), engine.chunks(new)
        count = max(len(old_parts), len(new_parts))
        record_id = str(uuid.uuid5(uuid.NAMESPACE_URL, ref + ":" + path))
        info = {**describe(path), **metadata.get(path, {})}
        kind = "新增" if before is None else "删除" if after is None else "修改"
        first_row = book["修改记录"].max_row + 1
        for index in range(count):
            row_number = book["修改记录"].max_row + 1
            values = {
                "序号": row_number - 1, "项目": "harness", "文件": path,
                "目的": info["目的"], "功能": info["功能"], "变更类型": kind,
                "原代码": old_parts[index] if index < len(old_parts) else "",
                "修改后的代码": new_parts[index] if index < len(new_parts) else "",
                "记录ID": record_id, "批次ID": "net-" + ref[:16], "分段": f"{index + 1}/{count}",
                "项目版本（前→后）": f"{baseline_version} → {current['version']}",
                "修改前HEAD": ref, "修改后HEAD": current["head"],
                "修改前SHA256": engine.digest(before), "修改后SHA256": engine.digest(after),
                "代码存储格式": json.dumps({"before": old_format, "after": new_format, "before_mode": entry["before_mode"], "after_mode": entry["after_mode"]}),
                "验证结果": info.get("验证结果", "已核对官方Git原文、当前文件与SHA256；本次整理未重新运行项目功能测试"),
                "升级与插件兼容影响": info.get("升级与插件兼容影响", "按本文件最终差异在新版独立分支适配，并核对相关接口与依赖；不包含外部plugins项目实现"),
                "源码基线代次": ref + "@net-diff", "修改日期": stamp,
            }
            engine.put_row(book["修改记录"], [values[h] for h in engine.HEADERS])
        last_row = book["修改记录"].max_row
        seq = str(first_row - 1) if first_row == last_row else f"{first_row - 1}-{last_row - 1}"
        physical = str(first_row) if first_row == last_row else f"{first_row}-{last_row}"
        engine.put_row(overview, [number, path, kind, info["目的"], info["功能"], entry["added"], entry["deleted"], seq, physical, stamp])
        engine.put_row(book["文件基线"], [path, engine.digest(before), stamp, "官方基线原文SHA256；新增文件无官方原文"])
    overview.freeze_panes = "C2"
    for column, width in {"A": 12, "B": 75, "C": 12, "D": 48, "E": 32, "F": 12, "G": 12, "H": 17, "I": 21, "J": 28}.items():
        overview.column_dimensions[column].width = width
    for row in overview.iter_rows(min_row=2):
        overview.row_dimensions[row[0].row].height = 48
        if row[0].row % 2 == 0:
            for cell in row:
                cell.fill = PatternFill("solid", fgColor="F0F5FA")
    guide = book.create_sheet("使用说明")
    for row in [
        ("口径", "只记录harness相对官方版本的最终源码差异；同一文件只有一组官方原文→当前原文，不保留中间过程。"),
        ("官方基线", f"{baseline_version} / {ref}"),
        ("排除", "整个plugins项目、Markdown、文档及i18n摘要元数据、.agent/.agents、运行配置和凭据、缓存、依赖及构建输出。"),
        ("保留", "实现代码、CSS/资源、测试与影响构建/装配/依赖的必要配置。harness中的官方插件管理源码仍在范围内。"),
        ("阅读", "源码差异表每个文件一行；修改记录表保存完整官方原文与最终原文。大文件仅因Excel长度限制分段，不表示多次修改。"),
        ("移植", "export --rows使用修改记录表序号或源码差异表的移植序号；文件序号只用于阅读定位。旧台账序号已失效，不回放过程记录。"),
        ("验证", "check同时验证完整代码、SHA256、官方基线和当前源码；它不替代项目功能测试。"),
        ("日期", "修改日期是本轮净差异快照确认时间，不伪称为代码首次修改时间。"),
        ("更新", "harness源码修改前仍begin保存实际工作区快照，finish刷新最终差异；已恢复到官方基线的文件会从表中消失。"),
    ]:
        guide.append(row)
    guide.column_dimensions["A"].width = 18
    guide.column_dimensions["B"].width = 120
    for row in guide:
        guide.row_dimensions[row[0].row].height = 42
        for cell in row:
            cell.alignment = Alignment(vertical="top", wrap_text=True)
        row[0].font = Font(bold=True)
    book["文件基线"].sheet_state = "hidden"
    return book


def hashes(source, engine):
    return {path: (engine.digest(value["before"]), engine.digest(value["after"]), value["before_mode"], value["after_mode"]) for path, value in source.items()}


def rebuild_locked(root, ref, engine, metadata=None):
    source = collect(root, ref, engine)
    book = build_book(root, ref, source, engine, metadata or {})
    engine.validate(book)
    if hashes(source, engine) != hashes(collect(root, ref, engine), engine):
        book.close()
        raise engine.LedgerError("采样期间源码发生变化；未覆盖Excel，请协调停写后重试")
    rows = book["修改记录"].max_row - 1
    engine.save(root, book)
    engine.write_json(root / POLICY, {"mode": "net_diff", "project": "harness", "base_commit": ref, "updated": engine.now()})
    return {"workbook": str(root / "iterate.xlsx"), "mode": "net_diff", "base_commit": ref, "files": len(source), "rows": rows,
            "numbers": [1, rows] if rows else [], "excel_rows": [2, rows + 1] if rows else [],
            "changes": {kind: sum(("新增" if v["before"] is None else "删除" if v["after"] is None else "修改") == kind for v in source.values()) for kind in ("新增", "修改", "删除")}}


def consolidate(root, ref, engine):
    with engine.lock(root):
        active = [m["id"] for m in engine.pending(root) if any(included(f["path"]) for f in m["files"])]
        if active:
            raise engine.LedgerError("存在源码活动批次，先完成或协调停写：" + ", ".join(active))
        ref = resolve_ref(root, ref)
        return rebuild_locked(root, ref, engine)


def policy(root):
    return json.loads((root / POLICY).read_text(encoding="utf-8"))


def begin(root, files, engine):
    selected = [v for v in files if included(engine.current_relative(root, engine.source_path(root, v)[1]))]
    if not selected:
        return {"ignored": True, "state": "out_of_scope", "files": [], "reason": "只登记harness非文档源码；MD、plugins及工作空间文件无需登记"}
    result = engine.begin(root, selected)
    with engine.lock(root):
        location = engine.manifest_path(root, result["batch"])
        manifest = json.loads(location.read_text(encoding="utf-8"))
        manifest["ledger_mode"] = "net_diff"
        engine.write_json(location, manifest)
    return result


def finish(root, args, engine):
    if any(not str(getattr(args, name)).strip() for name in ("purpose", "feature", "verification", "compatibility")):
        raise engine.LedgerError("目的、功能、验证结果及兼容影响必须填写；未验证请明确写明")
    with engine.lock(root):
        location = engine.manifest_path(root, args.batch)
        manifest = json.loads(location.read_text(encoding="utf-8"))
        if manifest.get("ledger_mode") != "net_diff":
            return {"batch": args.batch, "historical_batch": True, "ignored": True, "reason": "旧过程批次保留原快照，不再回填最终差异台账"}
        if manifest.get("state") == "completed":
            for path, expected in manifest.get("after_hashes", {}).items():
                if engine.digest(engine.read_source(root, path)) != expected:
                    raise engine.LedgerError("该批次已完成，之后的源码修改必须重新begin")
            return {"batch": args.batch, "already_recorded": True, "mode": "net_diff"}
        for entry in manifest["files"]:
            before = (location.parent / entry["snapshot"]).read_bytes() if entry["before_sha"] is not None else None
            if engine.digest(before) != entry["before_sha"]:
                raise engine.LedgerError("修改前快照损坏，不能继续登记")
        book = engine.load(root)
        metadata = summaries(book, engine)
        book.close()
        for entry in manifest["files"]:
            metadata[engine.current_relative(root, entry["path"])] = {"目的": args.purpose, "功能": args.feature,
                "验证结果": args.verification, "升级与插件兼容影响": args.compatibility}
        result = rebuild_locked(root, policy(root)["base_commit"], engine, metadata)
        manifest.update(state="completed", finished=engine.now(), after_hashes={f["path"]: engine.digest(engine.read_source(root, f["path"])) for f in manifest["files"]})
        engine.write_json(location, manifest)
        result["batch"] = args.batch
        return result


def check(root, engine):
    with engine.lock(root):
        book = engine.load(root)
        groups = engine.validate(book)
        ref = policy(root)["base_commit"]
        source = collect(root, ref, engine)
        recorded = {}
        problems = []
        for rows in groups.values():
            first = rows[0]
            path = first["文件"]
            if path in recorded or not included(path) or first["项目"] != "harness":
                problems.append(path)
            formats = json.loads(first["代码存储格式"])
            recorded[path] = {"before": engine.decode_code("".join(r["原代码"] or "" for r in rows), formats["before"]),
                              "after": engine.decode_code("".join(r["修改后的代码"] or "" for r in rows), formats["after"]),
                              "before_mode": formats.get("before_mode", "100644"), "after_mode": formats.get("after_mode", "100644")}
            if first["修改前HEAD"] != ref:
                problems.append(path)
        left, right = hashes(recorded, engine), hashes(source, engine)
        problems.extend(p for p in left.keys() | right.keys() if left.get(p) != right.get(p))
        active = [m["id"] for m in engine.pending(root) if any(included(f["path"]) for f in m["files"])]
        if book["源码差异"].max_row - 1 != len(groups):
            problems.append("源码差异概览与完整代码明细数量不符")
        book.close()
        return {"ok": not problems and not active, "mode": "net_diff", "workbook": str(root / "iterate.xlsx"),
                "base_commit": ref, "files": len(groups), "unrecorded_files": sorted(set(problems)), "pending_batches": active}
