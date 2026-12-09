#!/usr/bin/env python3
"""Unit tests for cf-qa-gate mwg_legacy_scan extension (ADR-0016, v3.7.0)."""

from __future__ import annotations

import ast
import json
import pathlib
import subprocess
import tempfile
import unittest
from typing import Any
from unittest import mock

REPO_ROOT = pathlib.Path(__file__).resolve().parent.parent
WORKFLOW_DIR = REPO_ROOT / "workflows" / "cf-qa-gate"
MWG_SKIP_NOTE = "mwg legacy-scan skipped: adapter not installed"


async def _exec_qa_gate(
    raw_args: dict[str, Any],
    agent_fn: Any,
) -> tuple[dict[str, Any], dict[str, Any]]:
    script_path = WORKFLOW_DIR / "workflow.py"
    source = script_path.read_text(encoding="utf-8")
    code_obj = compile(source, str(script_path), "exec", flags=ast.PyCF_ALLOW_TOP_LEVEL_AWAIT)
    logs: list[str] = []
    phases: list[str] = []

    async def _parallel(items: list[Any], fn: Any) -> list[Any]:
        return [await fn(item) for item in items]

    async def _trajectory(**_kwargs: Any) -> list[dict[str, Any]]:
        return []

    async def _call_tool(_name: str, **_kwargs: Any) -> str:
        return "ok"

    ns: dict[str, Any] = {
        "__name__": "workflow_cf_qa_gate",
        "args": raw_args,
        "WORKSPACES": (str(REPO_ROOT),),
        "phase": lambda name: phases.append(name),
        "log": lambda *parts: logs.append(" ".join(str(p) for p in parts)),
        "parallel": _parallel,
        "agent": agent_fn,
        "trajectory": _trajectory,
        "call_tool": _call_tool,
        "ToolError": RuntimeError,
    }
    coro = eval(code_obj, ns)
    await coro
    return ns, {"logs": logs, "phases": phases}


async def _ship_agent(**kwargs: Any) -> dict[str, Any]:
    if "cf-tester" in kwargs.get("role", ""):
        return {"passed": True, "failures": [], "command_summary": "ok"}
    return {"status": "SHIP", "blocking_defects": [], "non_blocking": [], "summary": "ok"}


class TestQaGateMwg(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self) -> None:
        self.ns, _ = await _exec_qa_gate({"verify_cmd": "true"}, _ship_agent)
        self._tmp = tempfile.TemporaryDirectory()
        tmp = pathlib.Path(self._tmp.name).resolve()
        self.target = tmp / "app"
        self.target.mkdir(parents=True)
        self.plugin_root = tmp / "plugin"
        adapter = self.plugin_root / "skills" / "cf-next-verify" / "scripts" / "mwg-adapter.mjs"
        adapter.parent.mkdir(parents=True)
        adapter.write_text("// stub\n", encoding="utf-8")
        self.adapter = adapter

    async def asyncTearDown(self) -> None:
        self._tmp.cleanup()

    def test_workflow_manifest_has_mwg_legacy_scan(self) -> None:
        manifest = json.loads((WORKFLOW_DIR / "workflow.json").read_text(encoding="utf-8"))
        prop = manifest["args"]["properties"]["mwg_legacy_scan"]
        self.assertEqual(
            prop, {"type": "string", "enum": ["off", "warn", "strict"], "default": "off"}
        )

    def test_validate_qa_args_mwg_legacy_scan(self) -> None:
        validate = self.ns["validate_qa_args"]
        self.assertEqual(validate({"verify_cmd": "npm test"})["mwg_legacy_scan"], "off")
        for valid in ("off", "warn", "strict"):
            self.assertEqual(
                validate({"verify_cmd": "npm test", "mwg_legacy_scan": valid})["mwg_legacy_scan"],
                valid,
            )
        for bad in ("error", True, 1, None):
            with self.assertRaises(ValueError):
                validate({"verify_cmd": "npm test", "mwg_legacy_scan": bad})

    def test_run_mwg_gate_off_is_noop(self) -> None:
        calls: list[list[str]] = []

        def _runner(argv: list[str], **_kwargs: Any) -> subprocess.CompletedProcess[str]:
            calls.append(argv)
            return subprocess.CompletedProcess(argv, 0, stdout="{}", stderr="")

        validated = self.ns["validate_qa_args"]({"verify_cmd": "true", "mwg_legacy_scan": "off"})
        res = self.ns["run_mwg_gate"](
            validated,
            runner=_runner,
            plugin_root=self.plugin_root,
            cwd=str(self.target.parent),
        )
        self.assertIsNone(res)
        self.assertEqual(calls, [])

    def test_run_mwg_gate_warn_and_strict_modes(self) -> None:
        sample_report = {
            "adapterVersion": "1.0.4",
            "telemetryDisabled": True,
            "mode": "warn",
            "status": "WARN",
            "target": ".",
            "scannedFileCount": 4,
            "activeGuideCount": 38,
            "activeRuleCount": 52,
            "totalFindings": 1,
            "rules": [
                {
                    "guideId": "js",
                    "ruleId": "js/copying-array-methods",
                    "summary": "Use toSorted()",
                    "verifierRubric": {
                        "keepWhen": ["Array copied via [...arr]"],
                        "dropWhen": ["Non-Array iterable"],
                    },
                    "findings": [
                        {
                            "file": "src/lib/repo.ts",
                            "line": 104,
                            "message": "Use filtered.toSorted()",
                            "lineContent": "[...filtered].sort()",
                        }
                    ],
                }
            ],
        }
        seen_envs: list[dict[str, str]] = []

        def _warn_runner(argv: list[str], **kwargs: Any) -> subprocess.CompletedProcess[str]:
            seen_envs.append(kwargs.get("env") or {})
            self.assertIs(kwargs.get("shell"), False)
            return subprocess.CompletedProcess(argv, 0, stdout=json.dumps(sample_report), stderr="")

        validated_warn = self.ns["validate_qa_args"](
            {"verify_cmd": "true", "target_dir": "app", "mwg_legacy_scan": "warn"}
        )
        warn_res = self.ns["run_mwg_gate"](
            validated_warn,
            runner=_warn_runner,
            plugin_root=self.plugin_root,
            cwd=str(self.target.parent),
        )
        assert warn_res is not None
        self.assertEqual(warn_res["status"], "WARN")
        self.assertEqual(warn_res["blocking"], [])
        self.assertEqual(len(warn_res["non_blocking"]), 1)
        self.assertIn("js/copying-array-methods", warn_res["non_blocking"][0])
        self.assertEqual(seen_envs[0].get("DISABLE_TELEMETRY"), "1")

        strict_report = dict(sample_report, mode="strict", status="FAIL")

        def _strict_runner(argv: list[str], **_kwargs: Any) -> subprocess.CompletedProcess[str]:
            return subprocess.CompletedProcess(argv, 1, stdout=json.dumps(strict_report), stderr="")

        validated_strict = self.ns["validate_qa_args"](
            {"verify_cmd": "true", "target_dir": "app", "mwg_legacy_scan": "strict"}
        )
        strict_res = self.ns["run_mwg_gate"](
            validated_strict,
            runner=_strict_runner,
            plugin_root=self.plugin_root,
            cwd=str(self.target.parent),
        )
        assert strict_res is not None
        self.assertEqual(strict_res["status"], "BLOCK")
        self.assertEqual(len(strict_res["blocking"]), 1)

    def test_evaluate_mwg_not_installed_skips_non_blocking(self) -> None:
        stderr = json.dumps({"code": "MWG_NOT_INSTALLED", "message": "run setup"})
        res = self.ns["evaluate_mwg_gate"](2, "", stderr, mode="strict")
        self.assertEqual(res["status"], "SKIPPED")
        self.assertEqual(res["blocking"], [])
        self.assertEqual(res["non_blocking"], [MWG_SKIP_NOTE])

        tamper = json.dumps({"code": "MWG_INTEGRITY_MISMATCH", "message": "tampered"})
        err_res = self.ns["evaluate_mwg_gate"](2, "", tamper, mode="warn")
        self.assertEqual(err_res["status"], "ERROR")
        self.assertIn("MWG_INTEGRITY_MISMATCH", err_res["blocking"][0])

        warn_rc1 = self.ns["evaluate_mwg_gate"](
            1,
            json.dumps({"status": "PASS", "rules": []}),
            "",
            mode="warn",
        )
        self.assertEqual(warn_rc1["status"], "ERROR")

    async def test_run_qa_gate_end_to_end_with_mwg_legacy_scan(self) -> None:
        clean_report = {
            "adapterVersion": "1.0.4",
            "telemetryDisabled": True,
            "mode": "warn",
            "status": "PASS",
            "target": ".",
            "scannedFileCount": 3,
            "activeGuideCount": 38,
            "activeRuleCount": 52,
            "totalFindings": 0,
            "rules": [],
        }
        fake_cp = subprocess.CompletedProcess(
            ["node"], 0, stdout=json.dumps(clean_report), stderr=""
        )
        with (
            mock.patch("os.getcwd", return_value=str(self.target)),
            mock.patch.dict(self.ns, {"_resolve_plugin_root": lambda: self.plugin_root}),
            mock.patch.object(subprocess, "run", return_value=fake_cp) as run_mock,
        ):
            verdict = await self.ns["run_qa_gate"](
                {"verify_cmd": "true", "mwg_legacy_scan": "warn"}
            )
        self.assertEqual(run_mock.call_count, 1)
        self.assertEqual(verdict["verdict"], "SHIP")
        self.assertIn("MWG legacy-scan gate: PASS.", verdict["answerability_statement"])


if __name__ == "__main__":
    unittest.main()
