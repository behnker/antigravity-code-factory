"""Unit tests for hooks/verify_skills_lock.py (deterministic, temp dirs only)."""

from __future__ import annotations

import hashlib
import io
import json
import os
import pathlib
import subprocess
import sys
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout

HOOKS_DIR = pathlib.Path(__file__).resolve().parent
if str(HOOKS_DIR) not in sys.path:
    sys.path.insert(0, str(HOOKS_DIR))

import verify_skills_lock as vsl  # noqa: E402

VENDORED_REL = "skills/cf-implement/references/typed-service-contracts.md"
VENDORED_BODY = (
    "<!-- vendored-from: google-labs-code/design.md@abc123:.agents/skills/x/SKILL.md"
    " | license: Apache-2.0 | adapted: 2026-12-06 -->\n"
    "> Adapted for Code Factory.\n\n# Typed Service Contracts\n"
)


def _sha(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


class _LockFixture(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.root = pathlib.Path(self._tmp.name).resolve()
        self.write(VENDORED_REL, VENDORED_BODY)
        self.lock = {
            "version": 1,
            "algorithm": "sha256-tree-v1",
            "entries": {
                "typed-service-contracts": {
                    "source": "google-labs-code/design.md",
                    "sourcePath": ".agents/skills/typed-service-contracts/SKILL.md",
                    "sourceCommit": "abc123",
                    "license": "Apache-2.0",
                    "vendoredAs": VENDORED_REL,
                    "sha256": _sha(VENDORED_BODY.encode("utf-8")),
                }
            },
        }
        self.save_lock()

    def tearDown(self) -> None:
        self._tmp.cleanup()

    def write(self, rel: str, text: str | bytes) -> pathlib.Path:
        path = self.root / rel
        path.parent.mkdir(parents=True, exist_ok=True)
        if isinstance(text, bytes):
            path.write_bytes(text)
        else:
            path.write_bytes(text.encode("utf-8"))
        return path

    def save_lock(self, raw: str | None = None) -> None:
        (self.root / "skills-lock.json").write_text(
            raw if raw is not None else json.dumps(self.lock, indent=2), encoding="utf-8"
        )

    def run_main(self, *extra: str) -> tuple[int, dict]:
        out, err = io.StringIO(), io.StringIO()
        with redirect_stdout(out), redirect_stderr(err):
            code = vsl.main(["--root", str(self.root), "--json", *extra])
        return code, json.loads(out.getvalue())

    def codes(self, report: dict) -> list[str]:
        return [e["code"] for e in report["errors"]]


class TestTreeHash(_LockFixture):
    def test_file_hash_is_plain_sha256_and_line_endings_hashed_as_is(self) -> None:
        a = self.write("x/a.txt", b"line\n")
        b = self.write("x/b.txt", b"line\r\n")
        self.assertEqual(vsl.compute_tree_hash(a), _sha(b"line\n"))
        self.assertNotEqual(vsl.compute_tree_hash(a), vsl.compute_tree_hash(b))

    def test_directory_hash_matches_spec_and_is_creation_order_independent(self) -> None:
        files = {"b.md": b"B", "a/z.md": b"Z", "a/c.md": b"C"}
        d1 = self.root / "d1"
        d2 = self.root / "d2"
        for rel in files:  # creation order 1
            p = d1 / rel
            p.parent.mkdir(parents=True, exist_ok=True)
            p.write_bytes(files[rel])
        for rel in reversed(list(files)):  # creation order 2
            p = d2 / rel
            p.parent.mkdir(parents=True, exist_ok=True)
            p.write_bytes(files[rel])
        expected_lines = "".join(
            f"{rel}\0{_sha(files[rel])}\n" for rel in sorted(files)
        ).encode("utf-8")
        self.assertEqual(vsl.compute_tree_hash(d1), _sha(expected_lines))
        self.assertEqual(vsl.compute_tree_hash(d1), vsl.compute_tree_hash(d2))

    def test_symlink_rejected(self) -> None:
        target = self.write("real.md", "x")
        link = self.root / "link.md"
        os.symlink(target, link)
        with self.assertRaises(ValueError):
            vsl.compute_tree_hash(link)


class TestVerify(_LockFixture):
    def test_clean_pass(self) -> None:
        code, report = self.run_main()
        self.assertEqual(code, 0)
        self.assertEqual(report, {"status": "ok", "checked": 1, "errors": []})

    def test_tamper_reports_hash_mismatch(self) -> None:
        self.write(VENDORED_REL, VENDORED_BODY + "tampered\n")
        code, report = self.run_main()
        self.assertEqual(code, 1)
        self.assertEqual(self.codes(report), ["LOCK_HASH_MISMATCH"])
        self.assertEqual(report["errors"][0]["entry"], "typed-service-contracts")

    def test_missing_target(self) -> None:
        (self.root / VENDORED_REL).unlink()
        code, report = self.run_main()
        self.assertEqual(code, 1)
        self.assertEqual(self.codes(report), ["LOCK_MISSING_TARGET"])

    def test_unlocked_vendored_file(self) -> None:
        self.write(
            "skills/cf-eval/references/agent-dx.md",
            "line1\nline2\n<!-- vendored-from: jpoehnelt/skills@x:a.md | license: MIT -->\n",
        )
        # marker past line 5 is ignored
        self.write("skills/cf-eval/references/late.md", "1\n2\n3\n4\n5\nvendored-from: x\n")
        # YAML-comment form inside front matter is detected
        self.write("skills/t/fixtures/a.DESIGN.md", "---\n# vendored-from: g/d@1:x | license: Apache-2.0\n")
        # node_modules is skipped
        self.write("skills/t/node_modules/pkg/r.md", "vendored-from: npm\n")
        code, report = self.run_main()
        self.assertEqual(code, 1)
        self.assertEqual(
            [(e["code"], e["path"]) for e in report["errors"]],
            [
                ("UNLOCKED_VENDORED_FILE", "skills/cf-eval/references/agent-dx.md"),
                ("UNLOCKED_VENDORED_FILE", "skills/t/fixtures/a.DESIGN.md"),
            ],
        )

    def test_files_inside_locked_directory_are_covered(self) -> None:
        self.write("skills/vend/dir/a.md", "vendored-from: x\n")
        self.lock["entries"]["vend-dir"] = dict(
            self.lock["entries"]["typed-service-contracts"],
            vendoredAs="skills/vend/dir",
            sha256=vsl.compute_tree_hash(self.root / "skills/vend/dir"),
        )
        self.save_lock()
        code, report = self.run_main()
        self.assertEqual(code, 0, report)

    def test_disallowed_license(self) -> None:
        self.lock["entries"]["typed-service-contracts"]["license"] = "GPL-3.0"
        self.save_lock()
        code, report = self.run_main()
        self.assertEqual(code, 1)
        self.assertEqual(self.codes(report), ["LICENSE_NOT_ALLOWED"])

    def test_malformed_json_exits_2(self) -> None:
        self.save_lock("{not json")
        code, report = self.run_main()
        self.assertEqual(code, 2)
        self.assertEqual(report["status"], "error")
        self.assertEqual(self.codes(report), ["LOCK_MALFORMED"])

    def test_structural_errors_exit_2(self) -> None:
        bad_variants = [
            {"version": 2, "algorithm": "sha256-tree-v1", "entries": {}},
            {"version": 1, "algorithm": "md5", "entries": {}},
            {"version": 1, "algorithm": "sha256-tree-v1", "entries": []},
            {"version": 1, "algorithm": "sha256-tree-v1", "entries": {"x": {"license": "MIT"}}},
            {"version": 1, "algorithm": "sha256-tree-v1", "entries": {"Bad Name": {}}},
        ]
        for variant in bad_variants:
            with self.subTest(variant=variant):
                self.save_lock(json.dumps(variant))
                code, _ = self.run_main()
                self.assertEqual(code, 2)
        self.save_lock('{"version":1,"version":1,"algorithm":"sha256-tree-v1","entries":{}}')
        self.assertEqual(self.run_main()[0], 2)

    def test_missing_lock_file_exits_2(self) -> None:
        (self.root / "skills-lock.json").unlink()
        code, report = self.run_main()
        self.assertEqual(code, 2)
        self.assertEqual(self.codes(report), ["LOCK_MISSING"])

    def test_path_escape_rejected(self) -> None:
        outside = self.root.parent / "outside-secret.md"
        for bad in ("../outside-secret.md", str(outside), "skills/../../x", "skills\\x", "C:/x"):
            with self.subTest(bad=bad):
                self.lock["entries"]["typed-service-contracts"]["vendoredAs"] = bad
                self.save_lock()
                code, report = self.run_main()
                self.assertEqual(code, 2)
                self.assertEqual(self.codes(report), ["LOCK_PATH_ESCAPE"])

    def test_symlink_escape_rejected(self) -> None:
        with tempfile.TemporaryDirectory() as other:
            secret = pathlib.Path(other) / "s.md"
            secret.write_text("secret", encoding="utf-8")
            os.symlink(secret, self.root / "skills" / "escape.md")
            self.lock["entries"]["typed-service-contracts"]["vendoredAs"] = "skills/escape.md"
            self.save_lock()
            code, report = self.run_main()
            self.assertEqual(code, 2)
            self.assertEqual(self.codes(report), ["LOCK_PATH_ESCAPE"])


class TestUpdate(_LockFixture):
    def test_update_round_trip_is_deterministic(self) -> None:
        self.write(VENDORED_REL, VENDORED_BODY + "v2\n")
        self.assertEqual(self.run_main()[0], 1)
        code, report = self.run_main("--update", "typed-service-contracts")
        self.assertEqual(code, 0)
        self.assertEqual(report["sha256"], _sha((VENDORED_BODY + "v2\n").encode("utf-8")))
        raw = (self.root / "skills-lock.json").read_text(encoding="utf-8")
        self.assertTrue(raw.endswith("}\n"))
        self.assertEqual(raw, vsl.serialize_lock(json.loads(raw)))
        self.assertIn('\n  "algorithm"', raw)
        self.assertEqual(self.run_main(), (0, {"status": "ok", "checked": 1, "errors": []}))
        # idempotent: second update yields byte-identical file
        self.run_main("--update", "typed-service-contracts")
        self.assertEqual((self.root / "skills-lock.json").read_text(encoding="utf-8"), raw)
        self.assertEqual(sorted(p.name for p in self.root.iterdir()), ["skills", "skills-lock.json"])

    def test_update_unknown_entry_exits_2_and_does_not_write(self) -> None:
        before = (self.root / "skills-lock.json").read_bytes()
        code, report = self.run_main("--update", "nope")
        self.assertEqual(code, 2)
        self.assertEqual(self.codes(report), ["LOCK_UNKNOWN_ENTRY"])
        self.assertEqual((self.root / "skills-lock.json").read_bytes(), before)

    def test_update_missing_target_exits_1(self) -> None:
        (self.root / VENDORED_REL).unlink()
        code, report = self.run_main("--update", "typed-service-contracts")
        self.assertEqual(code, 1)
        self.assertEqual(self.codes(report), ["LOCK_MISSING_TARGET"])


class TestCLI(_LockFixture):
    def test_subprocess_text_mode_and_unknown_flag(self) -> None:
        script = str(HOOKS_DIR / "verify_skills_lock.py")
        ok = subprocess.run(
            [sys.executable, script, "--root", str(self.root)],
            capture_output=True, text=True, timeout=30, check=False,
        )
        self.assertEqual(ok.returncode, 0, ok.stderr)
        self.assertIn("OK:", ok.stdout)
        bad = subprocess.run(
            [sys.executable, script, "--bogus"],
            capture_output=True, text=True, timeout=30, check=False,
        )
        self.assertEqual(bad.returncode, 2)


if __name__ == "__main__":
    unittest.main()
