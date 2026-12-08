#!/usr/bin/env python3
"""Unit tests for v3.4.0 cf-visual-assets HITL approve/manifest gates and cf-qa-gate arg."""

from __future__ import annotations

import ast
import importlib.util
import json
import os
import pathlib
import subprocess
import sys
import tempfile
import unittest
from types import SimpleNamespace
from unittest import mock

REPO_ROOT = pathlib.Path(__file__).resolve().parent.parent
HITL_SCRIPT = REPO_ROOT / "hooks" / "hitl-gate.py"
SPEC = importlib.util.spec_from_file_location("hitl_gate_va", HITL_SCRIPT)
assert SPEC and SPEC.loader
hitl_gate = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(hitl_gate)


def _load_qa_workflow_module():
    wf_path = REPO_ROOT / "workflows" / "cf-qa-gate" / "workflow.py"
    source = wf_path.read_text(encoding="utf-8")
    tree = ast.parse(source, filename=str(wf_path))
    tree.body = [
        node
        for node in tree.body
        if not (isinstance(node, ast.Expr) and isinstance(node.value, ast.Await))
    ]
    code = compile(tree, str(wf_path), "exec")
    ns: dict[str, object] = {"__file__": str(wf_path), "__name__": "cf_qa_gate_va_test"}
    exec(code, ns)  # noqa: S102
    return ns


class TestHitlVisualAssetsGate(unittest.TestCase):
    def test_record_asset_approve_is_force_ask(self) -> None:
        cmds = [
            'node skills/cf-visual-assets/scripts/record-asset.mjs approve --id hero --by "Ralph"',
            "node record-asset.mjs approve --id hero --by Ralph",
            'echo ok && node ./record-asset.mjs approve --id pair-1 --by "Ralph"',
        ]
        for cmd in cmds:
            with self.subTest(cmd=cmd):
                res = hitl_gate.evaluate_command(cmd)
                self.assertEqual(res["decision"], "force_ask")
                self.assertIn("Human sign-off for a Human-Lit visual asset", res["reason"])

    def test_other_visual_asset_commands_are_allow(self) -> None:
        cmds = [
            "node skills/cf-visual-assets/scripts/record-asset.mjs ingest --file hero.jpg --origin ai --brief hero.brief.json --cli-json out.json",
            "node skills/cf-visual-assets/scripts/record-asset.mjs remove --id hero",
            "node skills/cf-visual-assets/scripts/lint-image-brief.mjs --brief hero.brief.json --strict",
            "node skills/cf-visual-assets/scripts/brief-to-prompt.mjs --brief hero.brief.json --json",
            "node skills/cf-visual-assets/scripts/audit-visual-assets.mjs --root academy --json",
        ]
        for cmd in cmds:
            with self.subTest(cmd=cmd):
                self.assertEqual(hitl_gate.evaluate_command(cmd), {"decision": "allow"})

    def test_direct_manifest_file_edits_are_force_ask(self) -> None:
        for tool_name in ("write_file", "edit_file", "write_to_file", "replace_file_content"):
            for target in (
                "design/assets/assets.manifest.json",
                "/Users/ralphb/Projects_Personal/Project_Antigravity/academy/design/assets/assets.manifest.json",
            ):
                with self.subTest(tool=tool_name, target=target):
                    payload = {"toolCall": {"name": tool_name, "args": {"Path": target}}}
                    proc = subprocess.run(
                        [sys.executable, str(HITL_SCRIPT)],
                        input=json.dumps(payload),
                        text=True,
                        capture_output=True,
                        check=True,
                    )
                    out = json.loads(proc.stdout)
                    self.assertEqual(out["decision"], "force_ask")
                    self.assertIn("assets.manifest.json", out["reason"])

    def test_non_manifest_file_edits_are_allow(self) -> None:
        for target in (
            "design/assets/briefs/hero.brief.json",
            "academy/src/app/page.tsx",
        ):
            with self.subTest(target=target):
                payload = {"toolCall": {"name": "write_file", "args": {"Path": target}}}
                proc = subprocess.run(
                    [sys.executable, str(HITL_SCRIPT)],
                    input=json.dumps(payload),
                    text=True,
                    capture_output=True,
                    check=True,
                )
                self.assertEqual(json.loads(proc.stdout), {"decision": "allow"})

    def test_kill_switch_disables_visual_asset_gate(self) -> None:
        with mock.patch.dict(os.environ, {"CF_DISABLE_VISUAL_ASSET_GATE": "1"}):
            self.assertEqual(
                hitl_gate.evaluate_command('node record-asset.mjs approve --id hero --by "Ralph"'),
                {"decision": "allow"},
            )
            self.assertEqual(
                hitl_gate.evaluate_file_write("academy/design/assets/assets.manifest.json"),
                {"decision": "allow"},
            )

    def test_hooks_json_registers_hitl_gate_for_file_tools(self) -> None:
        hooks_cfg = json.loads((REPO_ROOT / "hooks.json").read_text(encoding="utf-8"))
        matcher = hooks_cfg["code-factory-hitl-gate"]["PreToolUse"][0]["matcher"]
        self.assertIn("run_command", matcher)
        self.assertIn("write_file", matcher)
        self.assertIn("edit_file", matcher)


class TestQaGateVisualAssets(unittest.TestCase):
    def setUp(self) -> None:
        self.wf = _load_qa_workflow_module()

    def test_validate_qa_args_accepts_and_rejects_visual_assets_manifest(self) -> None:
        ok = self.wf["validate_qa_args"](
            {
                "verify_cmd": "pnpm test",
                "visual_assets_manifest": "design/assets/assets.manifest.json",
            }
        )
        self.assertEqual(ok["visual_assets_manifest"], "design/assets/assets.manifest.json")

        with self.assertRaises(ValueError):
            self.wf["validate_qa_args"](
                {"verify_cmd": "pnpm test", "visual_assets_manifest": "../escape.json"}
            )

    def test_evaluate_visual_assets_audit_pass_fail_and_error(self) -> None:
        pass_out = json.dumps({"verdict": "PASS", "counts": {"assets": 2, "errors": 0, "warnings": 0}, "findings": []})
        res_pass = self.wf["evaluate_visual_assets_audit"](0, pass_out, "")
        self.assertEqual(res_pass["status"], "PASS")
        self.assertEqual(res_pass["blocking"], [])

        fail_out = json.dumps(
            {
                "verdict": "FAIL",
                "counts": {"assets": 1, "errors": 1, "warnings": 1},
                "findings": [
                    {"code": "C2PA_MISSING", "severity": "error", "path": "public/hero.jpg", "message": "Missing C2PA"},
                    {"code": "SIZE_BUDGET_EXCEEDED", "severity": "warning", "path": "public/hero.jpg", "message": "Large"},
                ],
            }
        )
        res_fail = self.wf["evaluate_visual_assets_audit"](1, fail_out, "")
        self.assertEqual(res_fail["status"], "BLOCK")
        self.assertEqual(len(res_fail["blocking"]), 1)
        self.assertIn("C2PA_MISSING", res_fail["blocking"][0])
        self.assertEqual(len(res_fail["non_blocking"]), 1)

        res_err = self.wf["evaluate_visual_assets_audit"](2, "not json", "CONFIG_ERROR")
        self.assertEqual(res_err["status"], "ERROR")
        self.assertEqual(len(res_err["blocking"]), 1)

    def test_run_visual_assets_gate_and_verdict_synthesis(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            manifest = root / "design" / "assets" / "assets.manifest.json"
            manifest.parent.mkdir(parents=True)
            manifest.write_text('{"version":1,"assets":[]}\n', encoding="utf-8")

            fake_plugin = root / "plugin"
            script = fake_plugin / "skills" / "cf-visual-assets" / "scripts" / "audit-visual-assets.mjs"
            script.parent.mkdir(parents=True)
            script.write_text("// stub\n", encoding="utf-8")

            validated = self.wf["validate_qa_args"]({"verify_cmd": "pnpm test"})
            fake_fail = SimpleNamespace(
                returncode=1,
                stdout=json.dumps(
                    {
                        "verdict": "FAIL",
                        "counts": {"assets": 1, "errors": 1, "warnings": 0},
                        "findings": [
                            {
                                "code": "APPROVAL_REQUIRED",
                                "severity": "error",
                                "path": "public/hero.jpg",
                                "message": "Needs sign-off",
                            }
                        ],
                    }
                ),
                stderr="",
            )
            va_res = self.wf["run_visual_assets_gate"](
                validated,
                runner=lambda *a, **k: fake_fail,
                plugin_root=fake_plugin,
                cwd=str(root),
            )
            self.assertEqual(va_res["status"], "BLOCK")

            verdict = self.wf["synthesize_qa_verdict"](
                {"status": "SHIP", "blocking_defects": [], "non_blocking": [], "summary": "ok"},
                {"passed": True, "failures": [], "command_summary": "ok"},
                None,
                validated,
                None,
                va_res,
            )
            self.assertEqual(verdict["verdict"], "BLOCK")
            self.assertTrue(any("APPROVAL_REQUIRED" in d for d in verdict["blocking_defects"]))


if __name__ == "__main__":
    unittest.main()
