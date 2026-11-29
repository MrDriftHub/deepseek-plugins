"""Behavioral checks for the source-only net-difference workbook."""
from pathlib import Path
from types import SimpleNamespace
import json
import subprocess
import tempfile
import unittest

import ledger as engine
import ledger_net as net


class NetLedgerTests(unittest.TestCase):
    def setUp(self):
        temporary_root = Path(__file__).resolve().parents[4] / ".tools/version-ledger/test-workspaces"
        temporary_root.mkdir(parents=True, exist_ok=True)
        self.temp = tempfile.TemporaryDirectory(prefix="net-delta-", dir=temporary_root)
        self.root = Path(self.temp.name)
        self.repo = self.root / "harness"
        self.repo.mkdir()
        self.write("harness/package.json", '{"version":"0.2.2-rc.1"}\n')
        self.write("harness/src/a.ts", "export const value = 1\n")
        self.write("harness/src/deleted.ts", "export const removed = true\n")
        self.write("harness/README.md", "original docs\n")
        self.git("init", "-q")
        self.git("add", ".")
        self.git("-c", "user.name=Ledger Test", "-c", "user.email=ledger@example.invalid", "commit", "-qm", "official baseline")
        self.ref = self.git("rev-parse", "HEAD").decode().strip()
        engine.init(self.root)

    def tearDown(self):
        self.temp.cleanup()

    def write(self, path, text):
        target = self.root / path
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(text, encoding="utf-8", newline="")

    def git(self, *args):
        return subprocess.run(["git", "-C", str(self.repo), *args], check=True, capture_output=True).stdout

    def rows(self):
        book = engine.load(self.root)
        rows = engine.records(book)
        book.close()
        return rows

    def finish(self, batch, feature="final behavior"):
        return net.finish(self.root, SimpleNamespace(batch=batch, purpose="test source behavior", feature=feature,
                          verification="isolated behavioral test", compatibility="same public interface"), engine)

    def test_scope_and_final_state_use_official_bytes(self):
        self.write("harness/src/a.ts", "export const value = 3\n")
        self.write("harness/src/new.ts", "export const fresh = true\n")
        (self.repo / "src/deleted.ts").unlink()
        self.write("harness/README.md", "updated docs\n")
        self.write("harness/README.i18n.yaml", "documentation hashes\n")
        self.write("harness/.agents/notes.ts", "excluded skill data\n")
        self.write("plugins/src/plugin.ts", "excluded external plugin\n")
        result = net.consolidate(self.root, self.ref, engine)
        self.assertEqual(result["files"], 3)
        self.assertEqual(result["changes"], {"新增": 1, "修改": 1, "删除": 1})
        rows = {r["文件"]: r for r in self.rows()}
        self.assertEqual(rows["harness/src/a.ts"]["原代码"], "export const value = 1\n")
        self.assertEqual(rows["harness/src/a.ts"]["修改后的代码"], "export const value = 3\n")
        self.assertTrue(net.check(self.root, engine)["ok"])
        self.assertEqual(list(self.root.glob("*.xlsx")), [self.root / "iterate.xlsx"])

    def test_repeated_edits_replace_the_net_record_and_reverts_disappear(self):
        self.write("harness/src/a.ts", "export const value = 2\n")
        net.consolidate(self.root, self.ref, engine)
        first = net.begin(self.root, ["harness/src/a.ts"], engine)
        self.write("harness/src/a.ts", "export const value = 4\n")
        self.finish(first["batch"])
        rows = self.rows()
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["原代码"], "export const value = 1\n")
        self.assertEqual(rows[0]["修改后的代码"], "export const value = 4\n")
        second = net.begin(self.root, ["harness/src/a.ts"], engine)
        self.write("harness/src/a.ts", "export const value = 1\n")
        self.finish(second["batch"])
        self.assertEqual(self.rows(), [])
        self.assertTrue(net.check(self.root, engine)["ok"])

    def test_check_detects_unrecorded_source_changes_but_ignores_exclusions(self):
        net.consolidate(self.root, self.ref, engine)
        self.write("plugins/src/new.ts", "plugin changed\n")
        self.write("harness/README.md", "docs changed\n")
        self.assertTrue(net.check(self.root, engine)["ok"])
        self.write("harness/src/new.ts", "new source\n")
        result = net.check(self.root, engine)
        self.assertFalse(result["ok"])
        self.assertEqual(result["unrecorded_files"], ["harness/src/new.ts"])

    def test_old_process_batches_cannot_restore_excluded_history(self):
        self.write("plugins/package.json", '{"version":"1.0.0"}\n')
        self.write("plugins/old.js", "old plugin\n")
        old = engine.begin(self.root, ["plugins/old.js"])
        self.write("plugins/old.js", "changed plugin\n")
        engine.finish(self.root, old["batch"], "old process", "plugin event", "old test", "old contract")
        net.consolidate(self.root, self.ref, engine)
        self.assertTrue(self.finish(old["batch"])["historical_batch"])
        self.assertEqual(self.rows(), [])
        self.assertTrue(net.begin(self.root, ["plugins/old.js", "harness/README.md"], engine)["ignored"])

    def test_active_source_batch_blocks_a_global_rewrite(self):
        engine.begin(self.root, ["harness/src/a.ts"])
        with self.assertRaises(engine.LedgerError):
            net.consolidate(self.root, self.ref, engine)

    def test_large_and_formula_looking_code_roundtrips_exactly(self):
        value = "=literal_source_not_a_formula\n" + "export const emoji = '😀';\n" * 2400
        self.write("harness/src/large.ts", value)
        result = net.consolidate(self.root, self.ref, engine)
        self.assertGreater(result["rows"], result["files"])
        book = engine.load(self.root)
        groups = engine.validate(book)
        self.assertEqual(len(groups), 1)
        rows = next(iter(groups.values()))
        self.assertEqual("".join(r["修改后的代码"] or "" for r in rows), value)
        index = engine.HEADERS.index("修改后的代码") + 1
        self.assertEqual(book["修改记录"].cell(2, index).data_type, "s")
        self.assertEqual(book["源码差异"].max_row, 2)
        book.close()
        self.assertTrue(net.check(self.root, engine)["ok"])

    def test_export_is_a_single_official_to_final_patch(self):
        self.write("harness/src/a.ts", "export const value = 9\n")
        net.consolidate(self.root, self.ref, engine)
        exported = engine.export_changes(self.root, "1", "harness")
        manifest = json.loads((Path(exported["pack"]) / "manifest.json").read_text(encoding="utf-8"))
        self.assertEqual(len(manifest["entries"]), 1)
        entry = manifest["entries"][0]
        patch = Path(exported["pack"]) / entry["patch"]
        self.write("harness/src/a.ts", "export const value = 1\n")
        self.git("apply", "--check", str(patch))
        self.git("apply", str(patch))
        self.assertEqual((self.repo / "src/a.ts").read_text(encoding="utf-8"), "export const value = 9\n")


if __name__ == "__main__":
    unittest.main()
