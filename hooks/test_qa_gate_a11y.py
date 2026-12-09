#!/usr/bin/env python3
"""Unit tests for cf-qa-gate run_a11y_gate extension (spec §3.3)."""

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
FALLBACK_NOTE = "a11y runtime gate fell back to Chrome DevTools / browser diagnostic audit"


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


class TestQaGateA11y(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self) -> None:
        self.ns, _ = await _exec_qa_gate({"verify_cmd": "true"}, _ship_agent)
        self._tmp = tempfile.TemporaryDirectory()
        tmp = pathlib.Path(self._tmp.name).resolve()
        self.target = tmp / "app"
        (self.target / ".memory").mkdir(parents=True)
        (self.target / ".memory" / "feature-map.md").write_text("# Feature Map\n", encoding="utf-8")
        self.plugin_root = tmp / "plugin"
        script = self.plugin_root / "skills" / "cf-verify-map" / "scripts" / "run-verify-map.mjs"
        script.parent.mkdir(parents=True)
        script.write_text("// stub\n", encoding="utf-8")
        self.script = script

    async def asyncTearDown(self) -> None:
        self._tmp.cleanup()

    def test_workflow_manifest_has_run_a11y_gate(self) -> None:
        manifest = json.loads((WORKFLOW_DIR / "workflow.json").read_text(encoding="utf-8"))
        args_schema = manifest["args"]
        self.assertFalse(args_schema["additionalProperties"])
        prop = args_schema["properties"]["run_a11y_gate"]
        self.assertEqual(prop, {"type": "boolean", "default": False})
        self.assertEqual(
            manifest["outputSchema"]["required"],
            [
                "verdict",
                "blocking_defects",
                "non_blocking",
                "checks_passed",
                "viewports_verified",
                "answerability_statement",
            ],
        )

    def test_validate_qa_args_run_a11y_gate(self) -> None:
        validate = self.ns["validate_qa_args"]
        defaulted = validate({"verify_cmd": "npm test"})
        self.assertIs(defaulted["run_a11y_gate"], False)

        enabled = validate({"verify_cmd": "npm test", "run_a11y_gate": True})
        self.assertIs(enabled["run_a11y_gate"], True)

        for bad in ("true", 1, None, []):
            with self.assertRaises(ValueError):
                validate({"verify_cmd": "npm test", "run_a11y_gate": bad})

    def test_run_a11y_gate_false_is_noop(self) -> None:
        calls: list[list[str]] = []

        def _runner(argv: list[str], **_kwargs: Any) -> subprocess.CompletedProcess[str]:
            calls.append(argv)
            return subprocess.CompletedProcess(argv, 0, stdout="{}", stderr="")

        validated = self.ns["validate_qa_args"]({"verify_cmd": "true", "run_a11y_gate": False})
        res = self.ns["run_a11y_gate"](
            validated,
            runner=_runner,
            plugin_root=self.plugin_root,
            cwd=str(self.target),
        )
        self.assertIsNone(res)
        self.assertEqual(calls, [])

    def test_run_a11y_gate_skips_when_feature_map_missing(self) -> None:
        (self.target / ".memory" / "feature-map.md").unlink()
        calls: list[list[str]] = []

        def _runner(argv: list[str], **_kwargs: Any) -> subprocess.CompletedProcess[str]:
            calls.append(argv)
            return subprocess.CompletedProcess(argv, 0, stdout="{}", stderr="")

        validated = self.ns["validate_qa_args"]({"verify_cmd": "true", "run_a11y_gate": True})
        res = self.ns["run_a11y_gate"](
            validated,
            runner=_runner,
            plugin_root=self.plugin_root,
            cwd=str(self.target),
        )
        self.assertEqual(res, {"status": "SKIPPED", "blocking": [], "non_blocking": []})
        self.assertEqual(calls, [])

    def test_exit_1_propagates_blocking_defects_and_blocks_verdict(self) -> None:
        captured: list[dict[str, Any]] = []
        report = {
            "results": [
                {
                    "route": "/",
                    "viewport": 375,
                    "a11y": {
                        "mode": "strict",
                        "wcagLevel": "2.2",
                        "axeStatus": "ran",
                        "blocking": [
                            {
                                "code": "A11Y_CONTRAST_FAIL",
                                "selector": ".hero-cta",
                                "detail": "contrast 3.10:1 < 4.5:1",
                                "wcag": "1.4.3",
                            }
                        ],
                        "warnings": [
                            {
                                "code": "A11Y_AXE_MODERATE",
                                "selector": "footer",
                                "detail": "landmark-unique",
                            }
                        ],
                        "needsReview": [],
                    },
                }
            ]
        }

        def _runner(argv: list[str], **kwargs: Any) -> subprocess.CompletedProcess[str]:
            captured.append({"argv": argv, **kwargs})
            return subprocess.CompletedProcess(
                argv, 1, stdout=json.dumps(report), stderr=""
            )

        validated = self.ns["validate_qa_args"]({"verify_cmd": "true", "run_a11y_gate": True})
        a11y_res = self.ns["run_a11y_gate"](
            validated,
            runner=_runner,
            plugin_root=self.plugin_root,
            cwd=str(self.target),
        )
        self.assertEqual(len(captured), 1)
        self.assertEqual(
            captured[0]["argv"],
            ["node", str(self.script), "--map", ".memory/feature-map.md", "--all-viewports", "--a11y"],
        )
        self.assertIs(captured[0]["shell"], False)
        self.assertEqual(captured[0]["timeout"], 60)
        self.assertEqual(a11y_res["status"], "BLOCK")
        self.assertEqual(len(a11y_res["blocking"]), 1)
        self.assertIn("A11Y_CONTRAST_FAIL", a11y_res["blocking"][0])
        self.assertIn(".hero-cta", a11y_res["blocking"][0])

        verdict = self.ns["synthesize_qa_verdict"](
            {"status": "SHIP", "blocking_defects": [], "non_blocking": [], "summary": "ok"},
            {"passed": True, "failures": [], "command_summary": "ok"},
            None,
            validated,
            a11y_res=a11y_res,
        )
        self.assertEqual(verdict["verdict"], "BLOCK")
        self.assertTrue(any("A11Y_CONTRAST_FAIL" in d for d in verdict["blocking_defects"]))
        self.assertTrue(any("A11Y_AXE_MODERATE" in n for n in verdict["non_blocking"]))

    def test_exit_3_records_fallback_note_and_does_not_block(self) -> None:
        def _runner(argv: list[str], **_kwargs: Any) -> subprocess.CompletedProcess[str]:
            return subprocess.CompletedProcess(
                argv,
                3,
                stdout=json.dumps({"status": "PLAYWRIGHT_UNAVAILABLE"}),
                stderr="AXE_UNAVAILABLE",
            )

        validated = self.ns["validate_qa_args"]({"verify_cmd": "true", "run_a11y_gate": True})
        a11y_res = self.ns["run_a11y_gate"](
            validated,
            runner=_runner,
            plugin_root=self.plugin_root,
            cwd=str(self.target),
        )
        self.assertEqual(a11y_res["status"], "FALLBACK")
        self.assertEqual(a11y_res["blocking"], [])
        self.assertEqual(a11y_res["non_blocking"], [FALLBACK_NOTE])

        verdict = self.ns["synthesize_qa_verdict"](
            {"status": "SHIP", "blocking_defects": [], "non_blocking": [], "summary": "ok"},
            {"passed": True, "failures": [], "command_summary": "ok"},
            None,
            validated,
            a11y_res=a11y_res,
        )
        self.assertEqual(verdict["verdict"], "SHIP")
        self.assertEqual(verdict["blocking_defects"], [])
        self.assertIn(FALLBACK_NOTE, verdict["non_blocking"])

    async def test_run_qa_gate_end_to_end_with_run_a11y_gate(self) -> None:
        report = {
            "results": [
                {
                    "route": "/courses",
                    "viewport": 1440,
                    "a11y": {
                        "mode": "strict",
                        "wcagLevel": "2.2",
                        "axeStatus": "ran",
                        "blocking": [
                            {
                                "code": "A11Y_TARGET_SIZE_FAIL",
                                "selector": "button.chip",
                                "detail": "18x18 < 24x24",
                            }
                        ],
                        "warnings": [],
                        "needsReview": [],
                    },
                }
            ]
        }
        fake_cp = subprocess.CompletedProcess(
            ["node"], 1, stdout=json.dumps(report), stderr=""
        )
        with (
            mock.patch("os.getcwd", return_value=str(self.target)),
            mock.patch.dict(self.ns, {"_resolve_plugin_root": lambda: self.plugin_root}),
            mock.patch.object(subprocess, "run", return_value=fake_cp) as run_mock,
        ):
            verdict = await self.ns["run_qa_gate"](
                {"verify_cmd": "true", "run_a11y_gate": True}
            )
        self.assertEqual(run_mock.call_count, 1)
        self.assertEqual(verdict["verdict"], "BLOCK")
        self.assertEqual(
            verdict["blocking_defects"],
            ["A11y A11Y_TARGET_SIZE_FAIL (/courses@1440): button.chip - 18x18 < 24x24"],
        )


if __name__ == "__main__":
    unittest.main()
