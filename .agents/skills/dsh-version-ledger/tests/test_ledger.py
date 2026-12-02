"""Behavior tests use disposable workspaces; never open the production ledger."""
from __future__ import annotations

import base64
import hashlib
import importlib.util
import inspect
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest import mock

from openpyxl import load_workbook


SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "ledger.py"
SPEC = importlib.util.spec_from_file_location("ledger_under_test", SCRIPT)
ledger = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(ledger)
TEMP_ROOT = Path(os.environ.get("DSH_LEDGER_TEST_TMP", Path(tempfile.gettempdir()) / "dsh-ledger-tests"))


def checksum(value):
    return hashlib.sha256(value).hexdigest() if value is not None else None


def restore(rows, column, side):
    """Reconstruct the documented storage representation independently."""
    value = "".join(row[column] or "" for row in rows)
    encoding = json.loads(rows[0]["代码存储格式"])[side]
    if encoding == "absent":
        if value != "（文件不存在）":
            raise AssertionError("Missing-file marker changed")
        return None
    if encoding == "utf-8":
        return value.encode("utf-8")
    if encoding == "base64":
        return base64.b64decode(value, validate=True)
    raise AssertionError(f"Unexpected encoding: {encoding}")


class LedgerBehaviorTests(unittest.TestCase):
    def setUp(self):
        TEMP_ROOT.mkdir(parents=True, exist_ok=True)
        self.temporary = tempfile.TemporaryDirectory(prefix="dsh-ledger-test-", dir=TEMP_ROOT)
        self.root = Path(self.temporary.name).resolve()
        self.root.relative_to(TEMP_ROOT.resolve())
        for project in ("webpage", "desktop"):
            repo = self.root / project
            repo.mkdir()
            (repo / "package.json").write_text('{"version":"0.2.2-rc.1"}\n', encoding="utf-8")
            (repo / "app.py").write_bytes(b"value = 1\n")
            self.git(repo, "init", "-q")
            self.git(repo, "config", "core.autocrlf", "false")
            self.git(repo, "config", "core.hooksPath", str(repo / ".no-hooks"))
            self.git(repo, "add", "package.json", "app.py")
            self.git(repo, "-c", "user.name=Ledger Test", "-c", "user.email=ledger-test@example.invalid", "commit", "-q", "-m", "fixture")
        (self.root / "README.md").write_bytes(b"Fixture workspace.\n")
        ledger.init(self.root)

    def tearDown(self):
        # The generated path is checked before TemporaryDirectory removes it.
        self.root.relative_to(TEMP_ROOT.resolve())
        self.temporary.cleanup()

    def git(self, repo, *args):
        result = subprocess.run(["git", "-C", str(repo), *args], capture_output=True, check=False)
        self.assertEqual(result.returncode, 0, result.stderr.decode("utf-8", errors="replace"))
        return result.stdout.decode("utf-8").strip()

    def begin(self, *files):
        kwargs = {}
        if "feature_id" in inspect.signature(ledger.begin).parameters:
            kwargs["feature_id"] = "test-feature"
        return ledger.begin(self.root, list(files), **kwargs)["batch"]

    def finish(self, batch, **overrides):
        kwargs = {
            "purpose": "Exercise a real source revision",
            "feature": "Test feature behavior",
            "verification": "Disposable-workspace behavior test",
            "compatibility": "No production or model requests",
        }
        parameters = inspect.signature(ledger.finish).parameters
        if "feature_name" in parameters:
            kwargs["feature_name"] = "test-feature"
        if "dependencies" in parameters:
            kwargs["dependencies"] = ()
        kwargs.update(overrides)
        return ledger.finish(self.root, batch, **kwargs)

    def rows(self):
        book = load_workbook(self.root / "iterate.xlsx")
        try:
            return ledger.records(book)
        finally:
            book.close()

    def groups(self):
        result = {}
        for row in self.rows():
            result.setdefault(row["记录ID"], []).append(row)
        return list(result.values())

    def workbook_bytes(self):
        return (self.root / "iterate.xlsx").read_bytes()

    def crash_after_workbook_save(self, batch):
        original = ledger.write_json

        def fail_completed_manifest(path, value):
            if path == ledger.manifest_path(self.root, batch) and value.get("state") == "completed":
                raise OSError("Simulated crash after workbook replacement")
            return original(path, value)

        with mock.patch.object(ledger, "write_json", side_effect=fail_completed_manifest):
            with self.assertRaises(OSError):
                self.finish(batch)

    def test_init_is_idempotent_and_creates_one_canonical_workbook(self):
        original = self.workbook_bytes()
        result = ledger.init(self.root)
        self.assertTrue(result["existing"])
        self.assertEqual(self.workbook_bytes(), original)
        self.assertEqual(list(self.root.glob("*.xlsx")), [self.root / "iterate.xlsx"])
        self.assertTrue(ledger.check(self.root)["ok"])

    def test_before_snapshot_is_actual_dirty_worktree_not_git_head(self):
        path = self.root / "webpage/app.py"
        before = b"preexisting_dirty = 2\r\n"
        after = b"current_task = 3\r\n"
        path.write_bytes(before)
        batch = self.begin("webpage/app.py")
        path.write_bytes(after)
        self.finish(batch)
        rows = self.groups()[0]
        self.assertEqual(restore(rows, "原代码", "before"), before)
        self.assertEqual(restore(rows, "修改后的代码", "after"), after)
        self.assertEqual(rows[0]["修改前SHA256"], checksum(before))
        self.assertEqual(rows[0]["修改后SHA256"], checksum(after))
        self.assertTrue(ledger.check(self.root)["ok"])

    def test_long_unicode_bom_crlf_and_formula_like_code_round_trip(self):
        before = b"\xef\xbb\xbf" + ("=before\r\n" + "😀" * 18000 + "甲" * 35000).encode("utf-8")
        after = b"\xef\xbb\xbf" + ("=after\r\n" + "🚀" * 25000 + "乙" * 50000 + "\r\n").encode("utf-8")
        path = self.root / "webpage/app.py"
        path.write_bytes(before)
        batch = self.begin("webpage/app.py")
        path.write_bytes(after)
        self.finish(batch)
        rows = self.groups()[0]
        self.assertGreater(len(rows), 2)
        self.assertEqual(restore(rows, "原代码", "before"), before)
        self.assertEqual(restore(rows, "修改后的代码", "after"), after)
        for row in rows:
            for column in ("原代码", "修改后的代码"):
                units = len((row[column] or "").encode("utf-16-le")) // 2
                self.assertLessEqual(units, 30000)
        self.assertEqual([row["序号"] for row in rows], list(range(1, len(rows) + 1)))

    def test_equals_prefix_is_stored_as_literal_not_a_formula(self):
        path = self.root / "webpage/app.py"
        path.write_bytes(b"=1+1\n")
        batch = self.begin("webpage/app.py")
        path.write_bytes(b"=HYPERLINK(\"https://example.invalid\",\"text\")\n")
        self.finish(batch)
        book = load_workbook(self.root / "iterate.xlsx", data_only=False)
        try:
            sheet = book["修改记录"]
            for name in ("原代码", "修改后的代码"):
                cell = sheet.cell(2, ledger.HEADERS.index(name) + 1)
                self.assertEqual(cell.data_type, "s")
                self.assertTrue(cell.value.startswith("="))
        finally:
            book.close()

    def test_illegal_xml_and_non_utf8_bytes_are_preserved(self):
        path = self.root / "webpage/app.py"
        before = b"before\x00\x01\xff\r\n"
        after = b"after\x00\x0b\xfe\r\n"
        path.write_bytes(before)
        batch = self.begin("webpage/app.py")
        path.write_bytes(after)
        self.finish(batch)
        rows = self.groups()[0]
        self.assertEqual(restore(rows, "原代码", "before"), before)
        self.assertEqual(restore(rows, "修改后的代码", "after"), after)
        formats = json.loads(rows[0]["代码存储格式"])
        self.assertEqual((formats["before"], formats["after"]), ("base64", "base64"))
        self.assertTrue(ledger.check(self.root)["ok"])

    def test_add_delete_modify_and_empty_file_in_one_batch(self):
        batch = self.begin("webpage/app.py", "desktop/app.py", "webpage/new.py", "desktop/empty.py")
        (self.root / "webpage/app.py").write_bytes(b"value = 2\n")
        (self.root / "desktop/app.py").unlink()
        (self.root / "webpage/new.py").write_bytes(b"created = True\n")
        (self.root / "desktop/empty.py").write_bytes(b"")
        result = self.finish(batch)
        self.assertEqual(result["changed_files"], 4)
        groups = {rows[0]["文件"]: rows for rows in self.groups()}
        self.assertEqual(groups["desktop/app.py"][0]["变更类型"], "删除")
        self.assertIsNone(restore(groups["desktop/app.py"], "修改后的代码", "after"))
        self.assertIsNone(restore(groups["webpage/new.py"], "原代码", "before"))
        self.assertEqual(restore(groups["desktop/empty.py"], "修改后的代码", "after"), b"")
        self.assertEqual(groups["desktop/empty.py"][0]["变更类型"], "新增")
        self.assertTrue(ledger.check(self.root)["ok"])

    def test_pending_batch_blocks_the_same_file_and_aliases(self):
        self.begin("desktop/app.py")
        for spelling in ("desktop/app.py", "webpage/../desktop/app.py"):
            with self.subTest(spelling=spelling):
                with self.assertRaises(ledger.LedgerError):
                    self.begin(spelling)

    def test_canonical_path_gets_the_actual_project(self):
        batch = self.begin("webpage/../desktop/app.py")
        (self.root / "desktop/app.py").write_bytes(b"value = 3\n")
        self.finish(batch)
        row = self.rows()[0]
        self.assertEqual(row["项目"], "desktop")
        self.assertEqual(row["文件"], "desktop/app.py")

    def test_escape_cache_and_credential_paths_are_refused(self):
        for name in ("../outside.py", ".tools/hidden.py", "webpage/.env", "webpage/.credentials.yaml", "iterate.xlsx"):
            with self.subTest(path=name):
                with self.assertRaises(ledger.LedgerError):
                    self.begin(name)

    def test_finish_retry_does_not_duplicate_rows(self):
        batch = self.begin("webpage/app.py")
        (self.root / "webpage/app.py").write_bytes(b"changed = True\n")
        first = self.finish(batch)
        count = len(self.rows())
        second = self.finish(batch)
        self.assertTrue(second["already_recorded"])
        self.assertEqual(first["excel_rows"], second["excel_rows"])
        self.assertEqual(len(self.rows()), count)

    def test_completed_batch_cannot_claim_later_changes(self):
        batch = self.begin("webpage/app.py")
        (self.root / "webpage/app.py").write_bytes(b"one = 1\n")
        self.finish(batch)
        (self.root / "webpage/app.py").write_bytes(b"two = 2\n")
        with self.assertRaises(ledger.LedgerError):
            self.finish(batch)

    def test_crash_after_save_recovers_without_duplicate_records(self):
        batch = self.begin("webpage/app.py")
        (self.root / "webpage/app.py").write_bytes(b"recoverable = True\n")
        self.crash_after_workbook_save(batch)
        saved_count = len(self.rows())
        self.assertGreater(saved_count, 0)
        manifest = json.loads(ledger.manifest_path(self.root, batch).read_text(encoding="utf-8"))
        self.assertEqual(manifest["state"], "pending")
        result = self.finish(batch)
        self.assertTrue(result["already_recorded"])
        self.assertEqual(len(self.rows()), saved_count)
        self.assertTrue(ledger.check(self.root)["ok"])

    def test_crash_recovery_does_not_drop_new_changes_in_unchanged_member(self):
        batch = self.begin("webpage/app.py", "desktop/app.py")
        (self.root / "webpage/app.py").write_bytes(b"one = 1\n")
        self.crash_after_workbook_save(batch)
        (self.root / "desktop/app.py").write_bytes(b"later = 2\n")
        with self.assertRaises(ledger.LedgerError):
            self.finish(batch)
        manifest = json.loads(ledger.manifest_path(self.root, batch).read_text(encoding="utf-8"))
        self.assertEqual(manifest["state"], "pending")

    def test_noop_completion_cannot_claim_later_changes(self):
        batch = self.begin("webpage/app.py")
        self.assertEqual(self.finish(batch)["excel_rows"], [])
        (self.root / "webpage/app.py").write_bytes(b"new_change = True\n")
        with self.assertRaises(ledger.LedgerError):
            self.finish(batch)

    def test_failed_replace_preserves_previous_workbook(self):
        batch = self.begin("webpage/app.py")
        (self.root / "webpage/app.py").write_bytes(b"one = 1\n")
        original_bytes = self.workbook_bytes()
        replace = ledger.os.replace

        def denied(source, destination):
            if Path(destination) == self.root / "iterate.xlsx":
                raise PermissionError("Simulated Excel file lock")
            return replace(source, destination)

        with mock.patch.object(ledger.os, "replace", side_effect=denied):
            with self.assertRaises(ledger.LedgerError):
                self.finish(batch)
        self.assertEqual(self.workbook_bytes(), original_bytes)
        self.assertEqual(list(self.root.glob(".iterate-*.tmp")), [])
        self.assertFalse(ledger.check(self.root)["ok"])

    def test_corrupt_snapshot_and_workbook_code_are_detected(self):
        batch = self.begin("webpage/app.py")
        location = ledger.manifest_path(self.root, batch)
        manifest = json.loads(location.read_text(encoding="utf-8"))
        snapshot = location.parent / manifest["files"][0]["snapshot"]
        before = snapshot.read_bytes()
        snapshot.write_bytes(b"corrupt")
        (self.root / "webpage/app.py").write_bytes(b"after = True\n")
        with self.assertRaises(ledger.LedgerError):
            self.finish(batch)
        snapshot.write_bytes(before)
        self.finish(batch)
        book = load_workbook(self.root / "iterate.xlsx")
        book["修改记录"].cell(2, ledger.HEADERS.index("原代码") + 1, "altered history")
        book.save(self.root / "iterate.xlsx")
        book.close()
        with self.assertRaises(ledger.LedgerError):
            ledger.check(self.root)

    def test_physical_row_number_tampering_is_detected(self):
        batch = self.begin("webpage/app.py")
        (self.root / "webpage/app.py").write_bytes(b"after = True\n")
        self.finish(batch)
        book = load_workbook(self.root / "iterate.xlsx")
        book["修改记录"].cell(2, 1, 99)
        book.save(self.root / "iterate.xlsx")
        book.close()
        with self.assertRaises(ledger.LedgerError):
            ledger.check(self.root)

    def test_check_detects_unrecorded_tracked_root_and_deleted_untracked_files(self):
        extra = self.root / "webpage/preexisting-untracked.py"
        extra.write_bytes(b"untracked = True\n")
        # Re-establish this disposable fixture before changing or deleting files.
        (self.root / "iterate.xlsx").unlink()
        ledger.init(self.root)
        extra.unlink()
        (self.root / "webpage/app.py").write_bytes(b"unrecorded = True\n")
        (self.root / "README.md").write_bytes(b"changed outside Git\n")
        result = ledger.check(self.root)
        self.assertFalse(result["ok"])
        self.assertTrue({"webpage/app.py", "webpage/preexisting-untracked.py", "README.md"}.issubset(result["unrecorded_files"]))

    def test_one_timestamp_is_used_for_all_segments_of_a_revision(self):
        path = self.root / "webpage/app.py"
        path.write_bytes(b"before\n")
        batch = self.begin("webpage/app.py")
        path.write_bytes(("a" * 100000).encode("ascii"))
        tick = iter(range(100))
        with mock.patch.object(ledger, "now", side_effect=lambda: f"2026-11-09 10:00:{next(tick):02d} +08:00"):
            self.finish(batch)
        rows = self.groups()[0]
        self.assertGreater(len(rows), 2)
        self.assertEqual(len({row["修改日期"] for row in rows}), 1)

    def test_two_processes_cannot_begin_overlapping_batches(self):
        worker = r'''
import importlib.util, inspect, json, pathlib, sys
spec = importlib.util.spec_from_file_location("ledger_worker", sys.argv[1])
module = importlib.util.module_from_spec(spec); spec.loader.exec_module(module)
root = pathlib.Path(sys.argv[2]); kwargs = {}
if "feature_id" in inspect.signature(module.begin).parameters: kwargs["feature_id"] = "test-feature"
try:
    print(json.dumps(module.begin(root, ["webpage/app.py"], **kwargs)))
except module.LedgerError as error:
    print(type(error).__name__); sys.exit(2)
'''
        children = [subprocess.Popen([sys.executable, "-B", "-c", worker, str(SCRIPT), str(self.root)], stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True) for _ in range(2)]
        try:
            outputs = [child.communicate(timeout=30) for child in children]
        finally:
            for child in children:
                if child.poll() is None:
                    child.kill()
                    child.communicate(timeout=5)
        self.assertEqual(sorted(child.returncode for child in children), [0, 2], outputs)
        self.assertEqual(len(ledger.pending(self.root)), 1)
        self.assertEqual(self.rows(), [])

    def test_two_processes_append_disjoint_revisions_without_lost_rows(self):
        batches = [self.begin("webpage/app.py"), self.begin("desktop/app.py")]
        (self.root / "webpage/app.py").write_bytes(b"web_revision = 2\n")
        (self.root / "desktop/app.py").write_bytes(b"desktop_revision = 2\n")
        worker = r'''
import importlib.util, inspect, json, pathlib, sys
spec = importlib.util.spec_from_file_location("ledger_worker", sys.argv[1])
module = importlib.util.module_from_spec(spec); spec.loader.exec_module(module)
kwargs = dict(purpose="Concurrent append", feature="Independent change", verification="Behavior test", compatibility="Fixture only")
if "feature_name" in inspect.signature(module.finish).parameters: kwargs["feature_name"] = "test-feature"
if "dependencies" in inspect.signature(module.finish).parameters: kwargs["dependencies"] = ()
print(json.dumps(module.finish(pathlib.Path(sys.argv[2]), sys.argv[3], **kwargs)))
'''
        children = [subprocess.Popen([sys.executable, "-B", "-c", worker, str(SCRIPT), str(self.root), batch], stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True) for batch in batches]
        try:
            outputs = [child.communicate(timeout=30) for child in children]
        finally:
            for child in children:
                if child.poll() is None:
                    child.kill()
                    child.communicate(timeout=5)
        self.assertEqual([child.returncode for child in children], [0, 0], outputs)
        rows = self.rows()
        self.assertEqual({row["文件"] for row in rows}, {"webpage/app.py", "desktop/app.py"})
        self.assertEqual([row["序号"] for row in rows], list(range(1, len(rows) + 1)))
        self.assertTrue(ledger.check(self.root)["ok"])

    def test_cli_workspace_override_checks_only_the_disposable_fixture(self):
        result = subprocess.run([sys.executable, "-B", str(SCRIPT), "--workspace", str(self.root), "check"], capture_output=True, text=True, timeout=30)
        self.assertEqual(result.returncode, 0, result.stderr)
        value = json.loads(result.stdout)
        self.assertTrue(value["ok"])
        self.assertEqual(Path(value["workbook"]), self.root / "iterate.xlsx")

    def make_target(self, name, files):
        target = self.root / "_targets" / name
        target.mkdir(parents=True)
        self.git(target, "init", "-q", "--object-format=sha1")
        self.git(target, "config", "core.autocrlf", "false")
        self.git(target, "config", "core.hooksPath", str(target / ".no-hooks"))
        for relative, value in files.items():
            path = target / relative
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(value)
        self.git(target, "add", ".")
        self.git(target, "-c", "user.name=Ledger Test", "-c", "user.email=ledger-test@example.invalid", "commit", "-q", "-m", "clean target")
        return target

    def apply_pack(self, target, pack):
        pack = Path(pack)
        manifest = json.loads((pack / "manifest.json").read_text(encoding="utf-8"))
        for entry in manifest["entries"]:
            for side in ("before", "after"):
                sha256 = entry[side + "_sha256"]
                if sha256 is None:
                    continue
                blob = (pack / "blobs" / sha256).read_bytes()
                self.assertEqual(checksum(blob), sha256)
                result = subprocess.run(["git", "-c", "core.autocrlf=false", "-C", str(target), "hash-object", "-w", "--stdin"], input=blob, capture_output=True, check=False)
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertEqual(result.stdout.decode().strip(), entry[side + "_git_blob"])
            if entry["patch"] is not None:
                self.git(target, "apply", "--3way", "--index", str(pack / entry["patch"]))
        return manifest

    def test_export_round_trip_applies_modified_added_deleted_crlf_and_binary_bytes(self):
        repo = self.root / "webpage"
        initial = {
            "app.py": (repo / "app.py").read_bytes(),
            "remove.bin": b"remove\x00binary\xff\r\n",
            "crlf.txt": b"line one\r\nline two\r\n",
        }
        for relative, value in initial.items():
            (repo / relative).write_bytes(value)
        self.git(repo, "add", ".")
        self.git(repo, "-c", "user.name=Ledger Test", "-c", "user.email=ledger-test@example.invalid", "commit", "-q", "-m", "portable fixture")
        (self.root / "iterate.xlsx").unlink()
        ledger.init(self.root)
        batch = self.begin("webpage/app.py", "webpage/remove.bin", "webpage/crlf.txt", "webpage/added.bin")
        expected = {
            "app.py": b"value = 42\n",
            "crlf.txt": b"\xef\xbb\xbfline one\r\nupdated two\r\n",
            "added.bin": bytes(range(256)) * 4,
        }
        (repo / "remove.bin").unlink()
        for relative, value in expected.items():
            (repo / relative).write_bytes(value)
        self.finish(batch)
        exported = ledger.export_changes(self.root)
        self.assertEqual(exported["entries"], 4)
        target = self.make_target("portable", initial)
        manifest = self.apply_pack(target, exported["pack"])
        self.assertTrue(all("feature_id" not in entry for entry in manifest["entries"]))
        for relative, value in expected.items():
            self.assertEqual((target / relative).read_bytes(), value)
        self.assertFalse((target / "remove.bin").exists())
        self.assertTrue(ledger.check(self.root)["ok"])

    def test_number_selection_keeps_order_without_exporting_other_changes(self):
        repo = self.root / "webpage"
        base = b"feature_a = 1\n" + b"# unchanged separator\n" * 10 + b"feature_b = 1\n"
        (repo / "app.py").write_bytes(base)
        self.git(repo, "add", "app.py")
        self.git(repo, "-c", "user.name=Ledger Test", "-c", "user.email=ledger-test@example.invalid", "commit", "-q", "-m", "two independent features")
        (self.root / "iterate.xlsx").unlink()
        ledger.init(self.root)
        first = self.begin("webpage/app.py")
        revision_a = base.replace(b"feature_a = 1", b"feature_a = 2")
        (repo / "app.py").write_bytes(revision_a)
        self.finish(first, feature="First function")
        other = self.begin("webpage/app.py")
        revision_b = revision_a.replace(b"feature_b = 1", b"feature_b = 2")
        (repo / "app.py").write_bytes(revision_b)
        self.finish(other, feature="Other function")
        second = self.begin("webpage/app.py")
        final = revision_b.replace(b"feature_a = 2", b"feature_a = 3")
        (repo / "app.py").write_bytes(final)
        self.finish(second, feature="First function")
        exported = ledger.export_changes(self.root, "1,3")
        target = self.make_target("feature-a-only", {"app.py": base})
        manifest = self.apply_pack(target, exported["pack"])
        self.assertEqual(len(manifest["entries"]), 2)
        self.assertEqual(manifest["selected_numbers"], [1, 3])
        self.assertLess(manifest["entries"][0]["excel_rows"][0], manifest["entries"][1]["excel_rows"][0])
        self.assertEqual((target / "app.py").read_bytes(), base.replace(b"feature_a = 1", b"feature_a = 3"))
        self.assertNotEqual((target / "app.py").read_bytes(), final)






    def test_registering_same_clean_base_does_not_create_a_new_generation(self):
        book = ledger.load(self.root)
        before = [tuple(row) for row in book["版本基线"].iter_rows(values_only=True)]
        book.close()
        result = ledger.baseline(self.root, "webpage", "Repeated baseline registration")
        self.assertTrue(result["already_registered"])
        book = ledger.load(self.root)
        after = [tuple(row) for row in book["版本基线"].iter_rows(values_only=True)]
        book.close()
        self.assertEqual(before, after)


    def rename_checkout(self):
        source, target = self.root / "webpage", self.root / "harness"
        source.resolve().relative_to(self.root)
        target.absolute().relative_to(self.root)
        source.rename(target)
        return target

    def test_harness_rename_checks_old_baselines_and_history_without_rewriting_them(self):
        repo = self.root / "webpage"
        (repo / "preexisting.txt").write_bytes(b"preexisting local work\n")
        book = ledger.load(self.root)
        ledger.put_row(book["文件基线"], ["webpage/preexisting.txt", checksum(b"preexisting local work\n"), ledger.now(), "Existing file baseline"])
        ledger.save(self.root, book)
        batch = self.begin("webpage/app.py")
        (repo / "app.py").write_bytes(b"value = 2\n")
        self.finish(batch)
        historical_rows = self.rows()
        before = self.workbook_bytes()
        repo = self.rename_checkout()
        self.assertTrue(ledger.check(self.root)["ok"])
        self.assertEqual(self.workbook_bytes(), before)
        (repo / "preexisting.txt").write_bytes(b"unrecorded edit\n")
        result = ledger.check(self.root)
        self.assertEqual(result["unrecorded_files"], ["harness/preexisting.txt"])
        (repo / "preexisting.txt").write_bytes(b"preexisting local work\n")
        batch = self.begin("harness/app.py")
        (repo / "app.py").write_bytes(b"value = 3\n")
        self.finish(batch)
        self.assertEqual(self.rows()[:len(historical_rows)], historical_rows)
        self.assertEqual(self.rows()[-1]["项目"], "harness")
        self.assertEqual(self.rows()[-1]["源码基线代次"], historical_rows[-1]["源码基线代次"])
        self.assertTrue(ledger.check(self.root)["ok"])

    def test_old_pending_snapshot_finishes_against_harness_and_blocks_alias_overlaps(self):
        old = self.begin("webpage/app.py")
        (self.root / "webpage/app.py").write_bytes(b"value = 2\n")
        self.finish(old)
        batch = self.begin("webpage/app.py")
        location = ledger.manifest_path(self.root, batch)
        original = json.loads(location.read_text(encoding="utf-8"))
        snapshot = location.parent / original["files"][0]["snapshot"]
        before = snapshot.read_bytes()
        repo = self.rename_checkout()
        with self.assertRaisesRegex(ledger.LedgerError, "占用"):
            self.begin("harness/app.py")
        with self.assertRaisesRegex(ledger.LedgerError, "未完成"):
            ledger.export_changes(self.root, project="harness")
        with self.assertRaisesRegex(ledger.LedgerError, "待完成"):
            ledger.baseline(self.root, "harness", "Cannot replace a pending alias base")
        result = ledger.check(self.root)
        self.assertEqual(result["unrecorded_files"], [])
        self.assertEqual(result["pending_batches"], [batch])
        (repo / "app.py").write_bytes(b"value = 3\n")
        finished = self.finish(batch)
        row = self.rows()[-1]
        self.assertEqual(row["文件"], "harness/app.py")
        self.assertEqual(row["项目"], "harness")
        self.assertEqual(row["变更类型"], "修改")
        self.assertEqual(row["修改前SHA256"], checksum(before))
        self.assertEqual(restore([row], "原代码", "before"), before)
        self.assertEqual(snapshot.read_bytes(), before)
        self.assertEqual(json.loads(location.read_text(encoding="utf-8"))["files"], original["files"])
        again = self.finish(batch)
        self.assertTrue(again["already_recorded"])
        self.assertEqual(again["numbers"], finished["numbers"])
        self.assertTrue(ledger.check(self.root)["ok"])

    def test_new_harness_begin_inherits_legacy_version_base(self):
        book = ledger.load(self.root)
        before = list(book["版本基线"].iter_rows(values_only=True))
        book.close()
        repo = self.rename_checkout()
        result = ledger.baseline(self.root, "harness", "Same checkout under its current name")
        self.assertTrue(result["already_registered"])
        batch = self.begin("harness/app.py")
        manifest = json.loads(ledger.manifest_path(self.root, batch).read_text(encoding="utf-8"))
        entry = manifest["files"][0]
        legacy = next(row for row in before[1:] if row[0] == "webpage")
        self.assertEqual(entry["project"], "harness")
        self.assertEqual(entry["base"]["head"], legacy[3])
        self.assertEqual(entry["base"]["generation"], f"{legacy[3]}@{legacy[4]}")
        book = ledger.load(self.root)
        self.assertEqual(list(book["版本基线"].iter_rows(values_only=True)), before)
        book.close()
        (repo / "app.py").write_bytes(b"value = 7\n")
        self.finish(batch)
        self.assertTrue(ledger.check(self.root)["ok"])

    def test_export_harness_replays_old_and_new_names_with_project_relative_paths(self):
        first = self.begin("webpage/app.py")
        (self.root / "webpage/app.py").write_bytes(b"value = 2\n")
        self.finish(first)
        repo = self.rename_checkout()
        second = self.begin("harness/app.py")
        (repo / "app.py").write_bytes(b"value = 3\n")
        self.finish(second)
        exported = ledger.export_changes(self.root, project="harness")
        target = self.make_target("renamed-checkout", {"app.py": b"value = 1\n"})
        manifest = self.apply_pack(target, exported["pack"])
        self.assertEqual(manifest["selected_numbers"], [1, 2])
        self.assertEqual([entry["project"] for entry in manifest["entries"]], ["harness", "harness"])
        self.assertEqual([entry["file"] for entry in manifest["entries"]], ["app.py", "app.py"])
        self.assertEqual([entry["source_file"] for entry in manifest["entries"]], ["webpage/app.py", "harness/app.py"])
        self.assertEqual((target / "app.py").read_bytes(), b"value = 3\n")

    def test_harness_alias_does_not_bypass_cross_generation_export_rejection(self):
        first = self.begin("webpage/app.py")
        (self.root / "webpage/app.py").write_bytes(b"value = 2\n")
        self.finish(first)
        repo = self.rename_checkout()
        self.git(repo, "add", "app.py")
        self.git(repo, "-c", "user.name=Ledger Test", "-c", "user.email=ledger-test@example.invalid", "commit", "-q", "-m", "new version fixture")
        ledger.baseline(self.root, "harness", "Explicit new version fixture")
        batch = self.begin("harness/app.py")
        (repo / "app.py").write_bytes(b"value = 3\n")
        self.finish(batch)
        with self.assertRaisesRegex(ledger.LedgerError, "不同源码基线"):
            ledger.export_changes(self.root, project="harness")
        self.assertEqual(ledger.export_changes(self.root, "2", "harness")["entries"], 1)

    def test_harness_does_not_alias_a_separate_existing_webpage_directory(self):
        repo = self.rename_checkout()
        legacy = self.root / "webpage"
        legacy.mkdir()
        (legacy / "app.py").write_bytes(b"separate checkout\n")
        self.assertEqual(ledger.read_source(self.root, "webpage/app.py"), b"separate checkout\n")
        self.assertEqual(ledger.read_source(self.root, "harness/app.py"), (repo / "app.py").read_bytes())
        self.assertEqual(ledger.current_project(self.root, "webpage"), "webpage")


    def test_new_layout_has_sequence_first_and_date_last_without_function_ids(self):
        book = ledger.load(self.root)
        headers = [cell.value for cell in book["修改记录"][1]]
        book.close()
        self.assertEqual(headers[0], "序号")
        self.assertEqual(headers[-1], "修改日期")
        self.assertNotIn("功能ID", headers)
        self.assertNotIn("依赖功能ID", headers)
        batch = self.begin("webpage/app.py")
        (self.root / "webpage/app.py").write_bytes(b"value = 99\n")
        result = self.finish(batch)
        self.assertEqual(result["numbers"], [1])
        self.assertEqual(result["excel_rows"], [2])

    def test_agent_directories_are_excluded_at_every_depth(self):
        for name in (".agent/skip.py", ".agents/skip.py", "webpage/.agents/skip.py", "desktop/.agent/skip.py"):
            with self.assertRaises(ledger.LedgerError):
                self.begin(name)
        directory = self.root / "webpage/.agents"
        directory.mkdir()
        (directory / "ignored.py").write_bytes(b"ignored = True\n")
        self.assertTrue(ledger.check(self.root)["ok"])

    def test_legacy_layout_migration_removes_agent_rows_and_preserves_other_code(self):
        batch = self.begin("webpage/app.py")
        (self.root / "webpage/app.py").write_bytes(b"value = 88\n")
        self.finish(batch)
        original = self.rows()[0]
        old_headers = ["Excel行序号", "修改日期", "功能ID", "项目", "文件", "目的", "功能", "原代码", "修改后的代码", "变更类型", "记录ID", "批次ID", "分段", "项目版本（前→后）", "修改前HEAD", "修改后HEAD", "修改前SHA256", "修改后SHA256", "代码存储格式", "验证结果", "升级与插件兼容影响", "依赖功能ID", "源码基线代次"]
        book = load_workbook(self.root / "iterate.xlsx")
        book.remove(book["修改记录"])
        sheet = book.create_sheet("修改记录", 0)
        sheet.append(old_headers)
        excluded = [".agent/a.py", ".agents/b.py", "webpage/.agents/c.py"]
        for index, name in enumerate([original["文件"], *excluded], 2):
            row = dict(original)
            row.update({"Excel行序号": index, "功能ID": "old-id", "依赖功能ID": "[]", "文件": name})
            ledger.put_row(sheet, [row.get(header) for header in old_headers])
        for name in excluded:
            ledger.put_row(book["文件基线"], [name, "old-hash", ledger.now(), "Excluded directory"])
        book.save(self.root / "iterate.xlsx")
        book.close()
        result = ledger.migrate_layout(self.root)
        self.assertEqual(result["removed_directory_rows"], 3)
        self.assertEqual(result["removed_directory_baselines"], 3)
        rows = self.rows()
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["序号"], 1)
        self.assertEqual(restore(rows, "原代码", "before"), b"value = 1\n")
        self.assertEqual(restore(rows, "修改后的代码", "after"), b"value = 88\n")
        self.assertTrue(ledger.check(self.root)["ok"])
        again = ledger.migrate_layout(self.root)
        self.assertEqual(again["removed_directory_rows"], 0)

    def test_cli_no_longer_requires_or_exposes_function_identifier(self):
        result = subprocess.run([sys.executable, "-B", str(SCRIPT), "finish", "--help"], capture_output=True, text=True, timeout=30)
        self.assertEqual(result.returncode, 0)
        self.assertNotIn("--feature-id", result.stdout)
        self.assertNotIn("--depends-on", result.stdout)
        self.assertIn("--feature", result.stdout)


if __name__ == "__main__":
    unittest.main(verbosity=2)
