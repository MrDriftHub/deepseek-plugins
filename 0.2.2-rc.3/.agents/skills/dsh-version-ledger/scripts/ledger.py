"""Maintain the workspace's single Excel ledger and current official-source delta."""
from __future__ import annotations

import argparse
import base64
import contextlib
from datetime import datetime, timedelta, timezone
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import time
import uuid

from openpyxl import Workbook, load_workbook
from openpyxl.styles import Alignment, Font, PatternFill

HEADERS = [
    "序号", "项目", "文件", "目的", "功能", "原代码", "修改后的代码", "变更类型",
    "记录ID", "批次ID", "分段", "项目版本（前→后）", "修改前HEAD", "修改后HEAD",
    "修改前SHA256", "修改后SHA256", "代码存储格式", "验证结果", "升级与插件兼容影响", "源码基线代次", "修改日期",
]
PROJECT_HEADERS = ["项目", "目录", "项目版本", "Git基准提交", "建立日期", "备注"]
FILE_HEADERS = ["文件", "SHA256", "登记日期", "说明"]
PROJECTS = ("harness", "webpage", "desktop", "plugins")
BLOCKED_PARTS = {".git", ".agent", ".agents", "node_modules", ".cache", ".tools", ".logs", "__pycache__", ".aws", ".codex"}
MAX_UNITS = 30000


class LedgerError(Exception):
    pass


def now():
    return datetime.now(timezone(timedelta(hours=8))).strftime("%Y-%m-%d %H:%M:%S +08:00")


def digest(data):
    return hashlib.sha256(data).hexdigest() if data is not None else None


def key(path):
    return str(path).replace("\\", "/").casefold()


def current_project(root, project):
    """Resolve the retired checkout name without rewriting recorded history."""
    if project == "webpage" and (root / "harness").is_dir() and not (root / "webpage").exists() and not (root / "webpage").is_symlink():
        return "harness"
    return project


def current_relative(root, value):
    first, separator, rest = str(value).replace("\\", "/").partition("/")
    return current_project(root, first) + separator + rest


def source_key(root, value):
    return key(current_relative(root, value))


def project_bases(root, rows):
    return {current_project(root, row[0]): row for row in rows}


def git(repo, *args):
    result = subprocess.run(["git", "-C", str(repo), *args], capture_output=True, check=False)
    if result.returncode != 0:
        return ""
    value = result.stdout.decode("utf-8", errors="strict")
    return value if "-z" in args else value.strip()


def project_info(root, project):
    project = current_project(root, project)
    repo = root / project
    manifest = repo / "package.json"
    version = json.loads(manifest.read_text(encoding="utf-8-sig")).get("version", "未声明") if manifest.exists() else "未声明"
    return {"project": project, "version": version, "head": git(repo, "rev-parse", "HEAD")}


def source_path(root, value):
    path = Path(value)
    path = path if path.is_absolute() else root / path
    try:
        requested = path.absolute().relative_to(root)
        path = root / current_relative(root, requested.as_posix())
        resolved = path.resolve()
        relative = resolved.relative_to(root.resolve())
    except ValueError as error:
        raise LedgerError(f"文件必须位于工作空间内：{value}") from error
    if not relative.parts or any(part.casefold() in BLOCKED_PARTS for part in (*requested.parts, *relative.parts)):
        raise LedgerError(f"不能登记运行数据、依赖、凭据目录或仓库元数据：{value}")
    if (path.name.casefold().startswith(".env") and not path.name.casefold().endswith((".example", ".sample", ".template"))) or path.name.casefold() == ".credentials.yaml":
        raise LedgerError(f"不能把凭据文件复制进台账：{value}")
    if key(relative) == "iterate.xlsx" or path.is_dir():
        raise LedgerError(f"请指定源码文件，不能登记台账本身或整个目录：{value}")
    if path.is_symlink():
        raise LedgerError(f"请登记符号链接指向的实际源码文件：{value}")
    return resolved, relative.as_posix()


def read_source(root, value):
    path, _ = source_path(root, value)
    return path.read_bytes() if path.exists() else None


def project_of(relative):
    first = relative.split("/", 1)[0]
    return first if first in PROJECTS else "workspace"


def encode_code(data):
    if data is None:
        return "（文件不存在）", "absent"
    try:
        text = data.decode("utf-8")
        # Excel XML cannot represent some source bytes. Base64 is exact and reversible.
        if any(not (char in "\t\n\r" or 32 <= ord(char) <= 0xD7FF or 0xE000 <= ord(char) <= 0xFFFD or 0x10000 <= ord(char) <= 0x10FFFF) for char in text):
            raise ValueError("non-XML source character")
        return text, "utf-8"
    except (UnicodeDecodeError, ValueError):
        return base64.b64encode(data).decode("ascii"), "base64"


def decode_code(text, encoding):
    if encoding == "absent":
        if text != "（文件不存在）":
            raise LedgerError("不存在文件的代码占位符被修改")
        return None
    if encoding == "base64":
        return base64.b64decode(text, validate=True)
    if encoding == "utf-8":
        return text.encode("utf-8")
    raise LedgerError(f"未知代码格式：{encoding}")


def chunks(text):
    result, current, units = [], [], 0
    for char in text:
        width = 2 if ord(char) > 0xFFFF else 1
        if units + width > MAX_UNITS:
            result.append("".join(current))
            current, units = [], 0
        current.append(char)
        units += width
    result.append("".join(current))
    return result


@contextlib.contextmanager
def lock(root):
    directory = root / ".tools/version-ledger"
    directory.mkdir(parents=True, exist_ok=True)
    with (directory / "iterate.lock").open("a+b") as handle:
        handle.seek(0, os.SEEK_END)
        if handle.tell() == 0:
            handle.write(b"0")
            handle.flush()
        deadline = time.monotonic() + 15
        acquired = False
        while not acquired:
            try:
                handle.seek(0)
                if os.name == "nt":
                    import msvcrt
                    msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)
                else:
                    import fcntl
                    fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
                acquired = True
            except OSError:
                if time.monotonic() >= deadline:
                    raise LedgerError("另一进程正在更新唯一台账；稍后重试")
                time.sleep(0.1)
        try:
            yield
        finally:
            handle.seek(0)
            if os.name == "nt":
                import msvcrt
                msvcrt.locking(handle.fileno(), msvcrt.LK_UNLCK, 1)
            else:
                import fcntl
                fcntl.flock(handle, fcntl.LOCK_UN)


def put_row(sheet, values):
    number = sheet.max_row + 1
    if number > 1048576:
        raise LedgerError("Excel工作表已达到行数上限；不能截断记录")
    for column, value in enumerate(values, 1):
        if isinstance(value, str) and len(value.encode("utf-16-le")) // 2 > 32767:
            raise LedgerError("非代码字段超过Excel单元格长度上限；请精简元信息，代码由工具自动分段")
        cell = sheet.cell(number, column, value)
        if isinstance(value, str):
            cell.data_type = "s"  # Code beginning with '=' must never become an Excel formula.
        cell.alignment = Alignment(vertical="top", wrap_text=True)
    sheet.row_dimensions[number].height = 75 if sheet.title == "修改记录" else 30
    return number


def style(sheet, headers):
    sheet.append(headers)
    for cell in sheet[1]:
        cell.fill = PatternFill("solid", fgColor="18354A")
        cell.font = Font(color="FFFFFF", bold=True)
        cell.alignment = Alignment(vertical="center", wrap_text=True)
        sheet.column_dimensions[cell.column_letter].width = 25
    sheet.row_dimensions[1].height = 30
    sheet.freeze_panes = "D2" if sheet.title == "修改记录" else "A2"
    if sheet.title == "修改记录":
        widths = {"序号": 10, "项目": 14, "文件": 54, "目的": 36, "功能": 36, "原代码": 75, "修改后的代码": 75, "修改日期": 27}
        hidden = {"记录ID", "批次ID", "修改前HEAD", "修改后HEAD", "修改前SHA256", "修改后SHA256", "代码存储格式", "源码基线代次"}
        for cell in sheet[1]:
            sheet.column_dimensions[cell.column_letter].width = widths.get(cell.value, 25)
            sheet.column_dimensions[cell.column_letter].hidden = cell.value in hidden
    sheet.auto_filter.ref = sheet.dimensions


def records(book):
    sheet = book["修改记录"]
    return [dict(zip(HEADERS, values)) for values in sheet.iter_rows(min_row=2, values_only=True)]


def validate(book):
    for name, headers in (("修改记录", HEADERS), ("版本基线", PROJECT_HEADERS), ("文件基线", FILE_HEADERS)):
        if name not in book.sheetnames or [cell.value for cell in book[name][1]] != headers:
            raise LedgerError(f"台账结构被修改：{name}")
    groups = {}
    for physical_row, record in enumerate(records(book), 2):
        if record["序号"] != physical_row - 1:
            raise LedgerError(f"Excel第{physical_row}行的序号应为{physical_row - 1}；不要排序、插入或删除历史行")
        if excluded_agent_path(record["文件"]):
            raise LedgerError("台账仍含.agent/.agents目录记录，请运行migrate-layout移除")
        groups.setdefault(record["记录ID"], []).append(record)
    for record_id, rows in groups.items():
        first = rows[0]
        if not record_id or not first["批次ID"]:
            raise LedgerError("记录ID或批次ID缺失")
        total = len(rows)
        if [row["分段"] for row in rows] != [f"{index}/{total}" for index in range(1, total + 1)]:
            raise LedgerError(f"记录分段不完整：{record_id}")
        common = [name for name in HEADERS if name not in ("序号", "原代码", "修改后的代码", "分段")]
        if any(any(row[name] != first[name] for name in common) for row in rows):
            raise LedgerError(f"同一记录的文件/版本/校验信息不一致：{record_id}")
        formats = json.loads(first["代码存储格式"])
        for field, hash_field, side in (("原代码", "修改前SHA256", "before"), ("修改后的代码", "修改后SHA256", "after")):
            restored = decode_code("".join(row[field] or "" for row in rows), formats[side])
            if digest(restored) != first[hash_field]:
                raise LedgerError(f"代码内容与SHA256不符：{record_id} / {field}")
    return groups


def load(root):
    path = root / "iterate.xlsx"
    if not path.exists():
        raise LedgerError("唯一台账不存在，请先运行 init")
    book = load_workbook(path)
    try:
        validate(book)
    except Exception:
        book.close()
        raise
    return book


def save(root, book):
    temporary = root / f".iterate-{uuid.uuid4().hex}.tmp"
    try:
        for sheet in book:
            if sheet.title != "使用说明":
                sheet.auto_filter.ref = sheet.dimensions
        book.save(temporary)
        with temporary.open("r+b") as handle:
            os.fsync(handle.fileno())
        # Validate the actual serialized bytes before replacing the only authoritative workbook.
        with temporary.open("rb") as handle:
            check = load_workbook(handle)
            try:
                validate(check)
            finally:
                check.close()
        os.replace(temporary, root / "iterate.xlsx")
    except PermissionError as error:
        raise LedgerError("无法更新台账；请关闭占用 iterate.xlsx 的 Excel 窗口后重试，原文件未被覆盖") from error
    finally:
        book.close()
        temporary.unlink(missing_ok=True)


def changed_paths(root, info):
    project = current_project(root, info["project"])
    repo = root / project
    paths = set()
    for args in (("diff", "--name-only", "-z", "HEAD"), ("ls-files", "--others", "--exclude-standard", "-z")):
        paths.update(value for value in git(repo, *args).split("\0") if value)
    if info.get("head"):
        paths.update(value for value in git(repo, "diff", "--name-only", "-z", info["head"], "HEAD").split("\0") if value)
    else:
        paths.update(value for value in git(repo, "ls-files", "-z").split("\0") if value)
    result = set()
    for value in paths:
        try:
            _, relative = source_path(root, f"{project}/{value}")
            result.add(relative)
        except LedgerError:
            pass
    return result


def init(root):
    with lock(root):
        if (root / "iterate.xlsx").exists():
            book = load(root)
            count = len(records(book))
            book.close()
            return {"existing": True, "records": count, "workbook": str(root / "iterate.xlsx")}
        book = Workbook()
        book.remove(book.active)
        for name, headers in (("修改记录", HEADERS), ("版本基线", PROJECT_HEADERS), ("文件基线", FILE_HEADERS)):
            style(book.create_sheet(name), headers)
        sheet = book["修改记录"]
        baseline = set()
        for project in PROJECTS:
            if not (root / project).exists():
                continue
            info = project_info(root, project)
            put_row(book["版本基线"], [project, project + "/", info["version"], info["head"], now(), "初始化时的本地Git基准；不是历史修改日期。" if info["head"] else "尚无Git提交；台账不能替代Git历史。"])
            baseline.update(changed_paths(root, info))
        baseline.update(path.name for path in root.iterdir() if path.is_file() and path.name != "iterate.xlsx")
        for relative in sorted(baseline):
            try:
                value = read_source(root, relative)
            except LedgerError:
                continue
            put_row(book["文件基线"], [relative, digest(value), now(), "建立前的文件状态（空SHA表示当时已不存在）；不追溯、不伪造历史。"])
        notes = book.create_sheet("使用说明")
        notes.append(["DSH 单一修改台账", "说明"])
        for row in [
            ["唯一文件", "工作空间根目录 iterate.xlsx；不要为Web、Desktop或插件复制另一份。"],
            ["登记流程", "begin显式指定文件保存当前原文；修改和验证后finish；结束前check。"],
            ["物理行号", "第一列序号从1递增；实际Excel行号为序号+1。只追加，筛选查看，不排序或删改历史。"],
            ["长代码", "每段最多30000个UTF-16单位；同一记录ID的分段按序拼回完整原/后代码，不截断。"],
            ["二进制/特殊编码", "无法直接保存为Excel XML的字节以Base64存入代码列，代码存储格式标明，可精确恢复。"],
            ["版本边界", "Git基准是本地HEAD；基线不代表已验证官方最新版本。兼容影响必须结合实际代码与测试填写。"],
            ["功能移植", "按目的、功能和文件确定相关序号；export按所选序号导出有序补丁，不需要功能ID。"],
            ["检查边界", "check检查登记文件、已知Git变更和待完成批次；不会实时监控所有手工编辑。"],
            ["排除范围", ".agent和.agents目录（含子项目内同名目录）不进入记录或文件基线。"],
            ["列顺序", "第一列为序号，最后一列为修改日期；内部校验列默认隐藏。"],
            ["历史范围", "建立前已有修改只登记当前基线；无法确认的历史日期和原代码不编造。"],
        ]:
            put_row(notes, row)
        notes.column_dimensions["A"].width = 24
        notes.column_dimensions["B"].width = 115
        save(root, book)
        return {"created": True, "workbook": str(root / "iterate.xlsx"), "baseline_files": len(baseline)}


def transactions(root):
    directory = root / ".tools/version-ledger/transactions"
    directory.mkdir(parents=True, exist_ok=True)
    return directory


def manifest_path(root, batch):
    try:
        uuid.UUID(batch)
    except ValueError as error:
        raise LedgerError("批次ID不是有效UUID") from error
    return transactions(root) / batch / "manifest.json"


def pending(root):
    result = []
    for path in transactions(root).glob("*/manifest.json"):
        value = json.loads(path.read_text(encoding="utf-8"))
        if value.get("state") != "pending":
            continue
        value["files"] = [entry for entry in value["files"] if not excluded_agent_path(entry["path"])]
        if value["files"]:
            result.append(value)
    return result


def write_json(path, value):
    temporary = path.with_suffix(".tmp")
    temporary.write_text(json.dumps(value, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    os.replace(temporary, path)


def excluded_agent_path(value):
    return any(part.casefold() in {".agent", ".agents"} for part in str(value).replace("\\", "/").split("/"))


def file_mode(root, relative):
    project = current_project(root, project_of(relative))
    if project in PROJECTS:
        name = relative.split("/", 1)[1]
        value = git(root / project, "ls-files", "--stage", "--", name)
        if value:
            mode = value.split(" ", 1)[0]
            if mode in ("100644", "100755"):
                return mode
    return "100644"


def begin(root, files):
    with lock(root):
        book = load(root)
        bases = project_bases(root, book["版本基线"].iter_rows(min_row=2, values_only=True))
        book.close()
        selected = {key(relative): relative for _, relative in (source_path(root, value) for value in files)}
        for active in pending(root):
            overlap = [entry["path"] for entry in active["files"] if source_key(root, entry["path"]) in selected]
            if overlap:
                raise LedgerError(f"文件已被未完成批次 {active['id']} 占用：{', '.join(overlap)}")
        batch = str(uuid.uuid4())
        directory = transactions(root) / batch
        directory.mkdir()
        entries = []
        for index, relative in enumerate(selected.values()):
            value = read_source(root, relative)
            snapshot = f"{index}.before"
            if value is not None:
                (directory / snapshot).write_bytes(value)
            project = project_of(relative)
            info = project_info(root, project) if project in PROJECTS else {"version": "工作空间", "head": ""}
            baseline = bases.get(project)
            info["generation"] = f"{baseline[3] or 'uncommitted'}@{baseline[4]}" if baseline else "workspace"
            entries.append({"path": relative, "before_sha": digest(value), "snapshot": snapshot,
                            "before_mode": file_mode(root, relative),
                            "project": project, "base": info})
        manifest = {"id": batch, "state": "pending", "started": now(), "files": entries}
        write_json(directory / "manifest.json", manifest)
        return {"batch": batch, "files": list(selected.values()), "state": "pending"}


def finish(root, batch, purpose, feature, verification, compatibility, record_unchanged=False):
    if any(not str(value).strip() for value in (purpose, feature, verification, compatibility)):
        raise LedgerError("目的、功能、验证结果及兼容影响必须填写；未验证请明确写明")
    with lock(root):
        location = manifest_path(root, batch)
        if not location.exists():
            raise LedgerError("找不到批次快照；不能用Git HEAD冒充修改前内容")
        manifest = json.loads(location.read_text(encoding="utf-8"))
        manifest["files"] = [entry for entry in manifest["files"] if not excluded_agent_path(entry["path"])]
        book = load(root)
        existing = [row for row in records(book) if row["批次ID"] == batch]
        if existing:
            known = {source_key(root, row["文件"]): row["修改后SHA256"] for row in existing}
            for entry in manifest["files"]:
                expected = known.get(source_key(root, entry["path"]), entry["before_sha"])
                if digest(read_source(root, entry["path"])) != expected:
                    book.close()
                    raise LedgerError("该批次已登记，源码随后再次改变；请新建批次，不能覆盖旧记录")
            manifest["state"] = "completed"
            write_json(location, manifest)
            book.close()
            return {"batch": batch, "already_recorded": True, "numbers": [row["序号"] for row in existing], "excel_rows": [row["序号"] + 1 for row in existing]}
        if manifest["state"] != "pending":
            for entry in manifest["files"]:
                expected = manifest.get("after_hashes", {}).get(entry["path"], entry["before_sha"])
                if digest(read_source(root, entry["path"])) != expected:
                    book.close()
                    raise LedgerError("批次已经完成，之后的源码变动必须新建批次")
            book.close()
            return {"batch": batch, "state": manifest["state"], "excel_rows": []}
        rows, observed = [], {}
        recorded_at = now()
        for entry in manifest["files"]:
            before = (location.parent / entry["snapshot"]).read_bytes() if entry["before_sha"] is not None else None
            if digest(before) != entry["before_sha"]:
                raise LedgerError("修改前快照损坏，不能继续登记")
            after = read_source(root, entry["path"])
            observed[entry["path"]] = digest(after)
            if before == after and not record_unchanged:
                continue
            old, old_format = encode_code(before)
            new, new_format = encode_code(after)
            old_parts, new_parts = chunks(old), chunks(new)
            count = max(len(old_parts), len(new_parts))
            current = project_info(root, entry["project"]) if entry["project"] in PROJECTS else entry["base"]
            project = current_project(root, entry["project"])
            relative = current_relative(root, entry["path"])
            record_id = str(uuid.uuid4())
            for index in range(count):
                row_number = book["修改记录"].max_row + 1
                values = {
                    "序号": row_number - 1, "修改日期": recorded_at, "项目": project, "文件": relative, "目的": purpose, "功能": feature,
                    "原代码": old_parts[index] if index < len(old_parts) else "", "修改后的代码": new_parts[index] if index < len(new_parts) else "",
                    "变更类型": "兼容核对" if before == after else "新增" if before is None else "删除" if after is None else "修改",
                    "记录ID": record_id, "批次ID": batch, "分段": f"{index + 1}/{count}", "项目版本（前→后）": f"{entry['base']['version']} → {current['version']}",
                    "修改前HEAD": entry["base"]["head"], "修改后HEAD": current["head"], "修改前SHA256": digest(before), "修改后SHA256": digest(after),
                    "代码存储格式": json.dumps({"before": old_format, "after": new_format, "before_mode": entry["before_mode"], "after_mode": file_mode(root, entry["path"])}),
                    "验证结果": verification, "升级与插件兼容影响": compatibility,
                    "源码基线代次": entry["base"]["generation"],
                }
                put_row(book["修改记录"], [values[name] for name in HEADERS])
                rows.append(row_number)
        for relative, expected in observed.items():
            if digest(read_source(root, relative)) != expected:
                book.close()
                raise LedgerError("保存前源码又发生变化；本次未保存，请核对并重试")
        validate(book)
        if rows:
            save(root, book)
        else:
            book.close()
        manifest.update(state="completed", finished=now(), rows=rows, after_hashes=observed)
        write_json(location, manifest)
        return {"batch": batch, "numbers": [row - 1 for row in rows], "excel_rows": rows, "changed_files": len({row["文件"] for row in existing}) if existing else len({entry["path"] for entry in manifest["files"] if entry["before_sha"] != observed[entry["path"]]})}


def check(root):
    with lock(root):
        book = load(root)
        groups = validate(book)
        expected = {source_key(root, row[0]): (current_relative(root, row[0]), row[1]) for row in book["文件基线"].iter_rows(min_row=2, values_only=True)}
        candidates = {value[0] for value in expected.values()}
        for row in records(book):
            relative = current_relative(root, row["文件"])
            expected[source_key(root, relative)] = (relative, row["修改后SHA256"])
            candidates.add(relative)
        bases = project_bases(root, book["版本基线"].iter_rows(min_row=2, values_only=True))
        for row in bases.values():
            candidates.update(changed_paths(root, {"project": row[0], "head": row[3]}))
        problems = []
        for relative in sorted(candidates):
            current = digest(read_source(root, relative))
            known = expected.get(key(relative))
            if known is None or current != known[1]:
                problems.append(relative)
        active = pending(root)
        book.close()
        return {"ok": not problems and not active, "workbook": str(root / "iterate.xlsx"), "records": len(groups),
                "unrecorded_files": problems, "pending_batches": [value["id"] for value in active]}


def migrate_layout(root):
    """Apply the user's layout/exclusion correction to the existing single workbook."""
    with lock(root):
        target = root / "iterate.xlsx"
        if not target.exists():
            raise LedgerError("没有可调整的台账，请先init")
        book = load_workbook(target)
        original = book["修改记录"]
        old_headers = [cell.value for cell in original[1]]
        allowed = set(HEADERS) | {"Excel行序号", "功能ID", "依赖功能ID"}
        if any(name not in allowed for name in old_headers):
            raise LedgerError("台账有未知自定义列，不能自动删除，请先核对")
        previous = [dict(zip(old_headers, values)) for values in original.iter_rows(min_row=2, values_only=True)]
        retained = [row for row in previous if not excluded_agent_path(row["文件"])]
        book.remove(original)
        sheet = book.create_sheet("修改记录", 0)
        style(sheet, HEADERS)
        for number, row in enumerate(retained, 1):
            row["序号"] = number
            put_row(sheet, [row.get(name) for name in HEADERS])
        baseline_sheet = book["文件基线"]
        removed_baselines = 0
        for row in range(baseline_sheet.max_row, 1, -1):
            if excluded_agent_path(baseline_sheet.cell(row, 1).value):
                baseline_sheet.delete_rows(row)
                removed_baselines += 1
        if "使用说明" in book.sheetnames:
            book.remove(book["使用说明"])
        notes = book.create_sheet("使用说明")
        notes.append(["DSH 单一修改台账", "说明"])
        for row in [
            ["唯一文件", "工作空间根目录iterate.xlsx；各项目和聊天共用，不另建台账。"],
            ["列顺序", "第一列序号从1开始递增，最后一列为修改日期；实际Excel行号=序号+1。"],
            ["排除目录", ".agent与.agents目录（包括子项目内同名目录）不进入记录或文件基线。"],
            ["登记方式", "begin保存修改前原文；修改后finish；不需要功能ID。功能用自然语言描述。"],
            ["查看与移植", "list查看序号；export --rows 1-3,7按序号导出完整记录，跨分段自动包含。"],
            ["原文保真", "长代码分段保存，非UTF8或XML不兼容字节标记Base64；拼回后校验SHA256。"],
            ["历史保护", "本次按用户要求清理目录记录并重排序号；以后只追加、不手工排序删改，内部记录ID不变。"],
            ["升级边界", "按功能描述和文件选完整修改及其依赖；遇不同源码基线需明确选取序号，不盲目重放全部历史。"],
        ]:
            put_row(notes, row)
        notes.column_dimensions["A"].width = 24
        notes.column_dimensions["B"].width = 115
        validate(book)
        save(root, book)
        return {"workbook": str(target), "first_column": HEADERS[0], "last_column": HEADERS[-1],
                "removed_directory_rows": len(previous) - len(retained), "removed_directory_baselines": removed_baselines,
                "retained_rows": len(retained)}


def list_changes(root):
    with lock(root):
        book = load(root)
        result = [{name: row[name] for name in ("序号", "项目", "文件", "目的", "功能", "修改日期")} for row in records(book)]
        book.close()
        return {"changes": result}


def baseline(root, project, note):
    """Append an explicit clean Git base after an authorized official-version checkout."""
    with lock(root):
        project = current_project(root, project)
        if any(current_project(root, entry["project"]) == project for batch in pending(root) for entry in batch["files"]):
            raise LedgerError("该项目有待完成批次，不能在修改途中更换源码基线")
        info = project_info(root, project)
        if not info["head"] or git(root / project, "diff", "HEAD", "--name-only"):
            raise LedgerError("更新基线要求存在HEAD，且已跟踪源码与HEAD一致；不能把工作区修改当作官方基线")
        book = load(root)
        previous = [row for row in book["版本基线"].iter_rows(min_row=2, values_only=True) if current_project(root, row[0]) == project]
        if previous and previous[-1][3] == info["head"] and previous[-1][2] == info["version"]:
            book.close()
            return {"project": project, "head": info["head"], "already_registered": True}
        put_row(book["版本基线"], [project, project + "/", info["version"], info["head"], now(), note])
        save(root, book)
        return {"project": project, "version": info["version"], "head": info["head"], "note": "新基线已登记；既有功能仍需逐一移植或明确核对，旧记录未删除。"}


def git_run(repo, *args, data=None):
    completed = subprocess.run(["git", "-c", "core.autocrlf=false", "-C", str(repo), *args], input=data, capture_output=True)
    if completed.returncode != 0:
        raise LedgerError(completed.stderr.decode("utf-8", errors="replace"))
    return completed.stdout


def make_patch(repo, relative, before, after, formats):
    """Diff raw Git blobs, avoiding filesystem attributes or newline conversion."""
    trees, objects = [], []
    for value, side in ((before, "before"), (after, "after")):
        git_run(repo, "read-tree", "--empty")
        object_id = None
        if value is not None:
            object_id = git_run(repo, "hash-object", "-w", "--stdin", data=value).decode().strip()
            git_run(repo, "update-index", "--add", "--cacheinfo", formats.get(side + "_mode", "100644"), object_id, relative)
        trees.append(git_run(repo, "write-tree").decode().strip())
        objects.append(object_id)
    patch = git_run(repo, "diff-tree", "--binary", "--full-index", "--no-commit-id", "-r", *trees, "--", relative)
    return patch, objects


def parse_numbers(value):
    if not value:
        return None
    result = set()
    for item in value.split(","):
        item = item.strip()
        match = re.fullmatch(r"([1-9]\d*)(?:-([1-9]\d*))?", item)
        if not match:
            raise LedgerError("序号请写成1,3-5；不是Excel物理行号")
        start, end = int(match[1]), int(match[2] or match[1])
        if end < start or end - start > 1048576:
            raise LedgerError("序号范围无效")
        result.update(range(start, end + 1))
    return result


def export_changes(root, selected_rows=None, project=None):
    selected = parse_numbers(selected_rows)
    project = current_project(root, project)
    with lock(root):
        book = load(root)
        groups = validate(book)
        all_rows = records(book)
        available = {row["序号"] for row in all_rows if project is None or current_project(root, row["项目"]) == project}
        if selected is not None and selected - available:
            raise LedgerError("所选序号不存在，或不属于指定项目")
        chosen = [rows for rows in groups.values() if (project is None or current_project(root, rows[0]["项目"]) == project) and (selected is None or any(row["序号"] in selected for row in rows))]
        if not chosen:
            raise LedgerError("没有可导出的修改记录")
        chosen.sort(key=lambda rows: rows[0]["序号"])
        projects = {current_project(root, rows[0]["项目"]) for rows in chosen}
        if any(current_project(root, entry["project"]) in projects for batch in pending(root) for entry in batch["files"]):
            raise LedgerError("所选项目存在未完成修改，请先登记")
        generations = {}
        for rows in chosen:
            first = rows[0]
            generations.setdefault((current_project(root, first["项目"]), source_key(root, first["文件"])), set()).add(first["源码基线代次"])
        if any(len(values) > 1 for values in generations.values()):
            raise LedgerError("同一文件包含不同源码基线的修改，请用--rows只选择此次要移植的一代记录")
        destination = root / ".tools/version-ledger/exports/records" / uuid.uuid4().hex
        (destination / "patches").mkdir(parents=True)
        (destination / "blobs").mkdir()
        cache = root / ".tools/version-ledger/tmp"
        cache.mkdir(exist_ok=True)
        entries = []
        with tempfile.TemporaryDirectory(prefix="export-", dir=cache) as directory:
            repo = Path(directory)
            git_run(repo, "init", "-q", "--object-format=sha1")
            for rows in chosen:
                first = rows[0]
                formats = json.loads(first["代码存储格式"])
                before = decode_code("".join(row["原代码"] or "" for row in rows), formats["before"])
                after = decode_code("".join(row["修改后的代码"] or "" for row in rows), formats["after"])
                project = current_project(root, first["项目"])
                relative = first["文件"].split("/", 1)[1] if project in PROJECTS else first["文件"]
                patch, objects = make_patch(repo, relative, before, after, formats)
                patch_name = f"patches/{len(entries) + 1:04d}-{project}-{first['记录ID']}.patch"
                if patch:
                    (destination / patch_name).write_bytes(patch)
                for value in (before, after):
                    if value is not None:
                        (destination / "blobs" / digest(value)).write_bytes(value)
                entries.append({"project": project, "source_project": first["项目"], "source_file": first["文件"], "numbers": [row["序号"] for row in rows], "file": relative, "record_id": first["记录ID"],
                    "excel_rows": [row["序号"] + 1 for row in rows], "patch": patch_name if patch else None,
                    "before_sha256": digest(before), "after_sha256": digest(after), "before_git_blob": objects[0], "after_git_blob": objects[1],
                    "source_version": first["项目版本（前→后）"], "generation": first["源码基线代次"], "before_head": first["修改前HEAD"], "after_head": first["修改后HEAD"],
                    "purpose": first["目的"], "feature": first["功能"], "verification": first["验证结果"], "compatibility": first["升级与插件兼容影响"]})
        manifest = {"schema": 2, "selected_numbers": [row["序号"] for rows in chosen for row in rows], "created": now(), "entries": entries,
                    "application_policy": "按所选修改顺序在各项目干净升级分支检查并移植；依赖通过功能说明核对，不使用功能ID。"}
        write_json(destination / "manifest.json", manifest)
        (destination / "APPLY.md").write_text(
            "# 功能移植包\n\n本包从唯一 iterate.xlsx 派生，manifest.json 按台账顺序列出逐次变更；不要整体覆盖新版文件。\n\n"
            "1. 核对依赖、目标版本和插件API。在目标项目新建干净升级分支，保留旧分支；workspace类改动在工作空间根目录处理。\n"
            "2. 逐条核对 blobs/<SHA256>，在目标Git仓库用 git hash-object -w --stdin 写入对应原始字节并核对 before_git_blob。不要用文本管道处理二进制。\n"
            "3. 按 entries 顺序在相应项目运行 git apply --check <patch>。若上下文变化，检查差异后使用 git apply --3way --index <patch>；有冲突则停止并适配，不强制覆盖。\n"
            "4. 无patch条目代表该代次已做等价/上游集成核对，仍须在新目标验证，不是自动成功。\n"
            "5. 核对功能依赖、运行回归验证；移植后的代码以新批次写回唯一台账，记录所参考的原序号。\n",
            encoding="utf-8")
        book.close()
        return {"pack": str(destination), "numbers": manifest["selected_numbers"], "entries": len(entries), "patches": sum(entry["patch"] is not None for entry in entries)}


def main():
    import ledger_net

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--workspace", type=Path, default=Path(__file__).resolve().parents[4], help="仅测试或显式迁移时指定；正常使用固定工作空间根目录")
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("init")
    start = commands.add_parser("begin")
    start.add_argument("--file", action="append", required=True)
    end = commands.add_parser("finish")
    end.add_argument("--batch", required=True)
    end.add_argument("--purpose", required=True)
    end.add_argument("--feature", required=True)
    end.add_argument("--verification", default="未验证")
    end.add_argument("--compatibility", required=True)
    end.add_argument("--record-unchanged", action="store_true", help="明确登记新版已等价实现/无需改动的文件；仍须实际核对")
    commands.add_parser("check")
    commands.add_parser("list")
    commands.add_parser("migrate-layout")
    compact = commands.add_parser("consolidate", help="按用户明确要求整理为官方基线到当前harness源码的最终差异")
    compact.add_argument("--ref", help="明确的官方Git提交；已启用净差异模式时默认保留现有基线")
    export = commands.add_parser("export")
    export.add_argument("--rows", help="第一列序号，例如1-3,7；多段记录自动完整包含")
    export.add_argument("--project", choices=(*PROJECTS, "workspace"))
    base = commands.add_parser("baseline")
    base.add_argument("--project", choices=PROJECTS, required=True)
    base.add_argument("--note", required=True)
    args = parser.parse_args()
    root = args.workspace.resolve()
    try:
        net_mode = ledger_net.enabled(root)
        engine = sys.modules[__name__]
        if args.command == "consolidate":
            reference = args.ref or (ledger_net.policy(root)["base_commit"] if net_mode else "HEAD")
            result = ledger_net.consolidate(root, reference, engine)
        elif net_mode and args.command == "begin":
            result = ledger_net.begin(root, args.file, engine)
        elif net_mode and args.command == "finish":
            result = ledger_net.finish(root, args, engine)
        elif net_mode and args.command == "check":
            result = ledger_net.check(root, engine)
        elif net_mode and args.command in ("baseline", "migrate-layout"):
            raise LedgerError("当前为最终净差异台账；升级官方基线请明确运行consolidate --ref <官方提交>，不再追加过程或旧布局")
        elif args.command == "init":
            result = init(root)
        elif args.command == "begin":
            result = begin(root, args.file)
        elif args.command == "finish":
            result = finish(root, args.batch, args.purpose, args.feature, args.verification, args.compatibility, args.record_unchanged)
        elif args.command == "list":
            result = list_changes(root)
        elif args.command == "migrate-layout":
            result = migrate_layout(root)
        elif args.command == "export":
            result = export_changes(root, args.rows, args.project)
        elif args.command == "baseline":
            result = baseline(root, args.project, args.note)
        else:
            result = check(root)
        print(json.dumps(result, ensure_ascii=False, indent=2))
        return 0 if result.get("ok", True) else 1
    except (LedgerError, OSError, ValueError, KeyError) as error:
        print(f"版本台账失败：{error}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
