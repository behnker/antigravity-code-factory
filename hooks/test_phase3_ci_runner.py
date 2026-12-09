#!/usr/bin/env python3
"""Deterministic unit & integration tests for Pillar 3 Headless CI Runner.

Exercises:
  - scripts/cf-ci-runner.py (pure Python 3 stdlib, --dry-run, --mock-stream,
    exits 0/1/2/3/4/5/6, fail-closed SHIP-with-error downgrade, secret redaction,
    JUnit XML via ElementTree, SARIF 2.1.0 + relative-path traversal rejection,
    and live child process-group termination on circuit-breaker trip).
  - templates/github/cf-pr-gate.yml (least-privilege pull_request gate checks).
"""

from __future__ import annotations

import ast
import contextlib
import importlib.util
import io
import json
import pathlib
import stat
import subprocess
import sys
import tempfile
import time
import unittest
import xml.etree.ElementTree as ET

REPO_ROOT = pathlib.Path(__file__).resolve().parent.parent
RUNNER_PATH = REPO_ROOT / "scripts" / "cf-ci-runner.py"
WORKFLOW_PATH = REPO_ROOT / "templates" / "github" / "cf-pr-gate.yml"
HOOK_STATE_PATH = REPO_ROOT / "hooks" / "hook_state.py"


def _load_module(name: str, path: pathlib.Path):
    spec = importlib.util.spec_from_file_location(name, str(path))
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module


runner = _load_module("cf_ci_runner_under_test", RUNNER_PATH)
hook_state = _load_module("hook_state_ref", HOOK_STATE_PATH)


def _write_ndjson(path: pathlib.Path, events: list[dict]) -> pathlib.Path:
    lines = [json.dumps(ev) for ev in events]
    path.write_text("\n".join(lines) + "\n", encoding="utf-8")
    return path


def _invoke_cli_captured(
    argv: list[str], *, agy_bin: str = "agy", clock=None
) -> tuple[int, str, str]:
    stdout_buf = io.StringIO()
    stderr_buf = io.StringIO()
    kwargs: dict = {"agy_bin": agy_bin}
    if clock is not None:
        kwargs["clock"] = clock
    with contextlib.redirect_stdout(stdout_buf), contextlib.redirect_stderr(stderr_buf):
        code = runner.run_cli(argv, **kwargs)
    return code, stdout_buf.getvalue(), stderr_buf.getvalue()


class TestPhase3CiRunner(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.tmp_dir = pathlib.Path(self._tmp.name)

    def tearDown(self) -> None:
        self._tmp.cleanup()

    # ------------------------------------------------------------------
    # 1. File hygiene, stdlib-only imports & parity with hook_state.py
    # ------------------------------------------------------------------
    def test_runner_executable_and_pure_stdlib(self) -> None:
        self.assertTrue(RUNNER_PATH.is_file(), "scripts/cf-ci-runner.py must exist")
        mode = RUNNER_PATH.stat().st_mode
        self.assertTrue(bool(mode & stat.S_IXUSR), "scripts/cf-ci-runner.py must be executable")
        source = RUNNER_PATH.read_text(encoding="utf-8")
        self.assertTrue(source.startswith("#!/usr/bin/env python3"))

        tree = ast.parse(source, filename=str(RUNNER_PATH))
        stdlib = sys.stdlib_module_names
        for node in ast.walk(tree):
            if isinstance(node, ast.Import):
                for alias in node.names:
                    top = alias.name.split(".")[0]
                    self.assertIn(top, stdlib, f"Non-stdlib import detected: {top}")
            elif isinstance(node, ast.ImportFrom):
                if node.module:
                    top = node.module.split(".")[0]
                    self.assertIn(top, stdlib, f"Non-stdlib import detected: {top}")

    def test_secret_patterns_parity_with_hook_state(self) -> None:
        self.assertEqual(
            len(runner.SECRET_REDACTION_PATTERNS),
            len(hook_state.SECRET_REDACTION_PATTERNS),
        )
        self.assertEqual(runner.ANSI_ESCAPE_RE.pattern, hook_state.ANSI_ESCAPE_RE.pattern)

    # ------------------------------------------------------------------
    # 2. --dry-run argv safety & input/path validation
    # ------------------------------------------------------------------
    def test_dry_run_exact_sandboxed_argv(self) -> None:
        code, stdout, stderr = _invoke_cli_captured(
            [
                "--prompt",
                "Audit pull request for security invariants",
                "--cwd",
                str(self.tmp_dir),
                "--model",
                "gemini-2.5-flash",
                "--max-turns",
                "10",
                "--max-seconds",
                "240",
                "--max-budget-usd",
                "1.25",
                "--dry-run",
            ]
        )
        self.assertEqual(code, runner.EXIT_SHIP, stderr)
        payload = json.loads(stdout)
        self.assertTrue(payload["dryRun"])
        argv = payload["argv"]
        self.assertEqual(
            argv,
            [
                "agy",
                "-p",
                "Audit pull request for security invariants",
                "--output-format",
                "stream-json",
                "--sandbox",
                "--print-timeout",
                "240s",
                "--model",
                "gemini-2.5-flash",
            ],
        )
        self.assertIn("--sandbox", argv)
        self.assertNotIn("--dangerously-skip-permissions", argv)
        self.assertNotIn("--yolo", argv)
        self.assertEqual(payload["cwd"], str(self.tmp_dir.resolve()))

    def test_dry_run_with_prompt_file(self) -> None:
        prompt_file = self.tmp_dir / "review.md"
        prompt_file.write_text("Check invariants and return JSON verdict.", encoding="utf-8")
        code, stdout, stderr = _invoke_cli_captured(
            [
                "--prompt-file",
                str(prompt_file),
                "--cwd",
                str(self.tmp_dir),
                "--dry-run",
            ]
        )
        self.assertEqual(code, runner.EXIT_SHIP, stderr)
        payload = json.loads(stdout)
        self.assertEqual(payload["argv"][2], "Check invariants and return JSON verdict.")
        self.assertNotIn("--model", payload["argv"])

    def test_rejects_symlink_and_non_directory_cwd(self) -> None:
        real_dir = self.tmp_dir / "real_ws"
        real_dir.mkdir()
        link_dir = self.tmp_dir / "link_ws"
        link_dir.symlink_to(real_dir)

        code, _, stderr = _invoke_cli_captured(
            ["--prompt", "test", "--cwd", str(link_dir), "--dry-run"]
        )
        self.assertEqual(code, runner.EXIT_INVALID)
        self.assertIn("symlink", stderr.lower())

        regular_file = self.tmp_dir / "not_a_dir.txt"
        regular_file.write_text("hi", encoding="utf-8")
        code2, _, _ = _invoke_cli_captured(
            ["--prompt", "test", "--cwd", str(regular_file), "--dry-run"]
        )
        self.assertEqual(code2, runner.EXIT_INVALID)

    def test_rejects_invalid_model_and_missing_prompt(self) -> None:
        code, _, _ = _invoke_cli_captured(
            ["--cwd", str(self.tmp_dir), "--dry-run"]
        )
        self.assertEqual(code, runner.EXIT_INVALID)

        code_bad_model, _, _ = _invoke_cli_captured(
            [
                "--prompt",
                "audit",
                "--cwd",
                str(self.tmp_dir),
                "--model",
                "--dangerously-skip-permissions",
                "--dry-run",
            ]
        )
        self.assertEqual(code_bad_model, runner.EXIT_INVALID)

        code_bad_budget, _, _ = _invoke_cli_captured(
            [
                "--prompt",
                "audit",
                "--cwd",
                str(self.tmp_dir),
                "--max-budget-usd",
                "-1.0",
                "--dry-run",
            ]
        )
        self.assertEqual(code_bad_budget, runner.EXIT_INVALID)

    # ------------------------------------------------------------------
    # 3. Deterministic --mock-stream exit codes 0, 1, 2, 3, 4, 5
    # ------------------------------------------------------------------
    def test_mock_stream_ship_exit_0_and_valid_reports(self) -> None:
        verdict_obj = {
            "verdict": "SHIP",
            "summary": "All security, schema, and test invariants verified.",
            "defects": [],
        }
        stream = _write_ndjson(
            self.tmp_dir / "ship.ndjson",
            [
                {"type": "init", "conversation_id": "conv-ship-01", "model": "gemini-2.5-flash"},
                {"type": "step_update", "step_index": 1, "state": "running", "text_delta": "Inspecting..."},
                {"type": "step_update", "step_index": 1, "state": "completed", "text_delta": "Done step 1"},
                {"type": "step_update", "step_index": 2, "state": "completed"},
                {
                    "type": "result",
                    "status": "completed",
                    "response": f"Review complete:\n```json\n{json.dumps(verdict_obj)}\n```",
                    "usage": {
                        "input_tokens": 100_000,
                        "cache_read_tokens": 40_000,
                        "output_tokens": 20_000,
                        "thinking_tokens": 10_000,
                    },
                },
            ],
        )
        junit_out = self.tmp_dir / "reports" / "junit.xml"
        sarif_out = self.tmp_dir / "reports" / "sarif.json"
        verdict_out = self.tmp_dir / "reports" / "verdict.json"

        code, stdout, stderr = _invoke_cli_captured(
            [
                "--cwd",
                str(self.tmp_dir),
                "--model",
                "gemini-2.5-flash",
                "--max-turns",
                "5",
                "--max-seconds",
                "120",
                "--max-budget-usd",
                "1.50",
                "--junit",
                str(junit_out),
                "--sarif",
                str(sarif_out),
                "--verdict-out",
                str(verdict_out),
                "--mock-stream",
                str(stream),
            ]
        )
        self.assertEqual(code, runner.EXIT_SHIP, stderr)

        verdict_data = json.loads(verdict_out.read_text(encoding="utf-8"))
        self.assertEqual(verdict_data["verdict"], "SHIP")
        self.assertFalse(verdict_data["downgradedFromShip"])
        # step_index 1 appeared twice (delta + completed) -> still 2 distinct turns!
        self.assertEqual(verdict_data["metrics"]["turnsUsed"], 2)
        # Cost: (60k * 0.15 + 40k * 0.0375 + 20k * 0.60 + 10k * 0.60) / 1e6 = 0.0285
        self.assertAlmostEqual(verdict_data["metrics"]["estimatedCostUsd"], 0.0285, places=6)

        # JUnit XML parses cleanly with 0 failures and 0 errors
        root = ET.fromstring(junit_out.read_bytes())
        suite = root.find("testsuite")
        assert suite is not None
        self.assertEqual(suite.attrib["name"], "code-factory-ci-gate")
        self.assertEqual(suite.attrib["failures"], "0")
        self.assertEqual(suite.attrib["errors"], "0")
        self.assertEqual(suite.attrib["tests"], "3")

        # SARIF 2.1.0 schema check
        sarif = json.loads(sarif_out.read_text(encoding="utf-8"))
        self.assertEqual(sarif["$schema"], "https://json.schemastore.org/sarif-2.1.0.json")
        self.assertEqual(sarif["version"], "2.1.0")
        self.assertEqual(sarif["runs"][0]["tool"]["driver"]["name"], "code-factory-ci-runner")
        self.assertEqual(sarif["runs"][0]["tool"]["driver"]["semanticVersion"], "3.2.0")
        self.assertEqual(sarif["runs"][0]["results"], [])
        self.assertEqual(json.loads(stdout)["exitCode"], 0)

    def test_mock_stream_block_exit_1_with_defects_and_xml_escaping(self) -> None:
        verdict_obj = {
            "verdict": "BLOCK",
            "summary": "Detected raw SQL & <unsafe> concatenation.",
            "defects": [
                {
                    "id": "def-1",
                    "ruleId": "CF-SEC-001",
                    "severity": "error",
                    "title": "Raw SQL concatenation <script>&\"'",
                    "message": "Use parameterized query instead of f-string.",
                    "file": "./src/api/users.py",
                    "line": 42,
                    "endLine": 45,
                }
            ],
        }
        stream = _write_ndjson(
            self.tmp_dir / "block.ndjson",
            [
                {"type": "init", "conversation_id": "conv-block-01"},
                {"type": "step_update", "step_index": 1},
                {
                    "type": "result",
                    "status": "completed",
                    "response": json.dumps(verdict_obj),
                    "usage": {"input_tokens": 10_000, "output_tokens": 1_000},
                },
            ],
        )
        junit_out = self.tmp_dir / "junit-block.xml"
        sarif_out = self.tmp_dir / "sarif-block.json"

        code, _, _ = _invoke_cli_captured(
            [
                "--cwd",
                str(self.tmp_dir),
                "--junit",
                str(junit_out),
                "--sarif",
                str(sarif_out),
                "--mock-stream",
                str(stream),
            ]
        )
        self.assertEqual(code, runner.EXIT_BLOCK)

        # JUnit parses cleanly despite XML special characters
        root = ET.fromstring(junit_out.read_bytes())
        suite = root.find("testsuite")
        assert suite is not None
        self.assertEqual(suite.attrib["failures"], "2")
        self.assertEqual(suite.attrib["errors"], "0")
        defect_tc = suite.find("./testcase[@name='def-1:CF-SEC-001']/failure")
        assert defect_tc is not None
        self.assertIn("<script>&\"'", defect_tc.attrib["message"])

        # SARIF normalizes ./src/api/users.py -> src/api/users.py
        sarif = json.loads(sarif_out.read_text(encoding="utf-8"))
        results = sarif["runs"][0]["results"]
        self.assertEqual(len(results), 1)
        self.assertEqual(results[0]["ruleId"], "CF-SEC-001")
        self.assertEqual(results[0]["level"], "error")
        phys = results[0]["locations"][0]["physicalLocation"]
        self.assertEqual(phys["artifactLocation"]["uri"], "src/api/users.py")
        self.assertEqual(phys["region"], {"startLine": 42, "endLine": 45})

    def test_fail_closed_downgrades_ship_with_error_defect_to_exit_1(self) -> None:
        verdict_obj = {
            "verdict": "SHIP",
            "summary": "Looks okay except one critical issue.",
            "defects": [
                {
                    "id": "def-err",
                    "ruleId": "CF-AUTH-002",
                    "severity": "error",
                    "title": "Missing auth middleware",
                    "message": "Endpoint lacks JWT verification.",
                    "file": "src/routes/admin.ts",
                    "line": 12,
                }
            ],
        }
        stream = _write_ndjson(
            self.tmp_dir / "downgrade.ndjson",
            [
                {"type": "step_update", "step_index": 1},
                {"type": "result", "response": json.dumps(verdict_obj), "usage": {}},
            ],
        )
        verdict_out = self.tmp_dir / "verdict-downgrade.json"
        code, _, _ = _invoke_cli_captured(
            [
                "--cwd",
                str(self.tmp_dir),
                "--verdict-json",
                str(verdict_out),
                "--mock-stream",
                str(stream),
            ]
        )
        self.assertEqual(code, runner.EXIT_BLOCK)
        saved = json.loads(verdict_out.read_text(encoding="utf-8"))
        self.assertEqual(saved["verdict"], "BLOCK")
        self.assertTrue(saved["downgradedFromShip"])
        self.assertIn("Downgraded SHIP -> BLOCK", saved["summary"])

    def test_mock_stream_malformed_or_missing_verdict_fails_closed_exit_2(self) -> None:
        # Case A: Prose without JSON
        prose_stream = _write_ndjson(
            self.tmp_dir / "prose.ndjson",
            [
                {"type": "step_update", "step_index": 1},
                {"type": "result", "response": "Everything looks fine! SHIP it!", "usage": {}},
            ],
        )
        sarif_out = self.tmp_dir / "sarif-invalid.json"
        junit_out = self.tmp_dir / "junit-invalid.xml"
        code, _, _ = _invoke_cli_captured(
            [
                "--cwd",
                str(self.tmp_dir),
                "--sarif",
                str(sarif_out),
                "--junit",
                str(junit_out),
                "--mock-stream",
                str(prose_stream),
            ]
        )
        self.assertEqual(code, runner.EXIT_INVALID)
        sarif = json.loads(sarif_out.read_text(encoding="utf-8"))
        self.assertEqual(sarif["runs"][0]["results"][0]["ruleId"], "CF-CI-VERDICT-INVALID")
        suite = ET.fromstring(junit_out.read_bytes()).find("testsuite")
        assert suite is not None
        self.assertEqual(suite.attrib["failures"], "1")

        # Case B: Missing result event completely
        empty_stream = _write_ndjson(
            self.tmp_dir / "no_result.ndjson",
            [{"type": "init", "conversation_id": "conv-missing"}],
        )
        code_missing, _, _ = _invoke_cli_captured(
            ["--cwd", str(self.tmp_dir), "--mock-stream", str(empty_stream)]
        )
        self.assertEqual(code_missing, runner.EXIT_INVALID)

        # Case C: Invalid schema field value
        bad_schema_stream = _write_ndjson(
            self.tmp_dir / "bad_schema.ndjson",
            [
                {
                    "type": "result",
                    "response": json.dumps(
                        {"verdict": "MAYBE", "summary": "Unsure", "defects": []}
                    ),
                }
            ],
        )
        code_bad_schema, _, _ = _invoke_cli_captured(
            ["--cwd", str(self.tmp_dir), "--mock-stream", str(bad_schema_stream)]
        )
        self.assertEqual(code_bad_schema, runner.EXIT_INVALID)

    def test_mock_stream_max_turns_circuit_breaker_exit_3(self) -> None:
        stream = _write_ndjson(
            self.tmp_dir / "turns.ndjson",
            [
                {"type": "init", "conversation_id": "conv-turns"},
                {"type": "step_update", "step_index": 1},
                {"type": "step_update", "step_index": 2},
                {"type": "step_update", "step_index": 3},
                {"type": "step_update", "step_index": 4},
                {
                    "type": "result",
                    "response": json.dumps({"verdict": "SHIP", "summary": "late", "defects": []}),
                },
            ],
        )
        junit_out = self.tmp_dir / "junit-turns.xml"
        sarif_out = self.tmp_dir / "sarif-turns.json"

        code, _, _ = _invoke_cli_captured(
            [
                "--cwd",
                str(self.tmp_dir),
                "--max-turns",
                "3",
                "--junit",
                str(junit_out),
                "--sarif",
                str(sarif_out),
                "--mock-stream",
                str(stream),
            ]
        )
        self.assertEqual(code, runner.EXIT_MAX_TURNS)

        sarif = json.loads(sarif_out.read_text(encoding="utf-8"))
        self.assertEqual(sarif["runs"][0]["results"][0]["ruleId"], "CF-CI-TURNS")
        self.assertEqual(sarif["runs"][0]["results"][0]["level"], "error")

        root = ET.fromstring(junit_out.read_bytes())
        err = root.find(".//testcase[@name='circuit-breaker-turns-budget-time']/error")
        assert err is not None
        self.assertEqual(err.attrib["type"], "CF-CI-TURNS")

    def test_mock_stream_timeout_circuit_breaker_exit_4(self) -> None:
        stream = _write_ndjson(
            self.tmp_dir / "timeout.ndjson",
            [
                {"type": "init", "conversation_id": "conv-timeout"},
                {"type": "step_update", "step_index": 1, "elapsed_seconds": 120},
                {"type": "step_update", "step_index": 2, "elapsed_seconds": 305},
            ],
        )
        junit_out = self.tmp_dir / "junit-timeout.xml"
        sarif_out = self.tmp_dir / "sarif-timeout.json"

        code, _, _ = _invoke_cli_captured(
            [
                "--cwd",
                str(self.tmp_dir),
                "--max-seconds",
                "300",
                "--junit",
                str(junit_out),
                "--sarif",
                str(sarif_out),
                "--mock-stream",
                str(stream),
            ]
        )
        self.assertEqual(code, runner.EXIT_TIMEOUT)

        sarif = json.loads(sarif_out.read_text(encoding="utf-8"))
        self.assertEqual(sarif["runs"][0]["results"][0]["ruleId"], "CF-CI-TIMEOUT")
        root = ET.fromstring(junit_out.read_bytes())
        err = root.find(".//testcase[@name='circuit-breaker-turns-budget-time']/error")
        assert err is not None
        self.assertEqual(err.attrib["type"], "CF-CI-TIMEOUT")

    def test_mock_stream_budget_circuit_breaker_exit_5_and_custom_pricing(self) -> None:
        # gemini-2.5-pro: 200k output tokens @ $10/1M = $2.00 > $1.50
        stream = _write_ndjson(
            self.tmp_dir / "budget.ndjson",
            [
                {"type": "init", "conversation_id": "conv-budget"},
                {
                    "type": "step_update",
                    "step_index": 1,
                    "usage_delta": {
                        "input_tokens": 100_000,
                        "cache_read_tokens": 0,
                        "output_tokens": 200_000,
                        "thinking_tokens": 0,
                    },
                },
            ],
        )
        junit_out = self.tmp_dir / "junit-budget.xml"
        sarif_out = self.tmp_dir / "sarif-budget.json"

        code, _, _ = _invoke_cli_captured(
            [
                "--cwd",
                str(self.tmp_dir),
                "--model",
                "gemini-2.5-pro",
                "--max-budget-usd",
                "1.50",
                "--junit",
                str(junit_out),
                "--sarif",
                str(sarif_out),
                "--mock-stream",
                str(stream),
            ]
        )
        self.assertEqual(code, runner.EXIT_MAX_BUDGET)
        sarif = json.loads(sarif_out.read_text(encoding="utf-8"))
        self.assertEqual(sarif["runs"][0]["results"][0]["ruleId"], "CF-CI-BUDGET")
        root = ET.fromstring(junit_out.read_bytes())
        err = root.find(".//testcase[@name='circuit-breaker-turns-budget-time']/error")
        assert err is not None
        self.assertEqual(err.attrib["type"], "CF-CI-BUDGET")

        # Verify custom --pricing-json override works deterministically
        pricing_file = self.tmp_dir / "pricing.json"
        pricing_file.write_text(
            json.dumps(
                {
                    "custom-ultra": {
                        "input": 50.0,
                        "cacheRead": 10.0,
                        "output": 100.0,
                        "thinking": 100.0,
                    }
                }
            ),
            encoding="utf-8",
        )
        code_custom, _, _ = _invoke_cli_captured(
            [
                "--cwd",
                str(self.tmp_dir),
                "--model",
                "custom-ultra",
                "--pricing-json",
                str(pricing_file),
                "--max-budget-usd",
                "1.00",
                "--mock-stream",
                str(stream),
            ]
        )
        self.assertEqual(code_custom, runner.EXIT_MAX_BUDGET)

    # ------------------------------------------------------------------
    # 4. Secret redaction & ANSI stripping across all output artifacts
    # ------------------------------------------------------------------
    def test_secret_redaction_and_ansi_stripping_across_all_outputs(self) -> None:
        # Construct synthetic secrets dynamically so secret-guard.py allows this test file.
        syn_ant = "sk-" + "ant-" + "A" * 24
        syn_ghp = "ghp" + "_" + "B" * 40
        syn_aws = "AKIA" + "12345678" + "90ABCDEF"
        syn_gapi = "AIza" + "C" * 35
        syn_bearer = "Bear" + "er " + "D" * 24
        syn_db = "postgres://" + "admin:" + "supersecret99@" + "db.internal:5432/prod"
        syn_pem = "-----BEGIN " + "PRIVATE KEY-----\nMIIEvA\n-----END " + "PRIVATE KEY-----"

        verdict_obj = {
            "verdict": "BLOCK",
            "summary": f"\x1b[31mLeaked\x1b[0m {syn_ant} and {syn_aws}",
            "defects": [
                {
                    "id": "sec-1",
                    "ruleId": "CF-SEC-LEAK",
                    "severity": "error",
                    "title": f"\x1b[1mToken leak {syn_ghp}\x1b[0m",
                    "message": f"Found {syn_gapi} | {syn_bearer} | {syn_db} | {syn_pem}",
                    "file": "src/config/secrets.ts",
                    "line": 7,
                }
            ],
        }
        stream = _write_ndjson(
            self.tmp_dir / "secrets.ndjson",
            [
                {"type": "step_update", "step_index": 1},
                {"type": "result", "response": json.dumps(verdict_obj), "usage": {}},
            ],
        )
        junit_out = self.tmp_dir / "junit-sec.xml"
        sarif_out = self.tmp_dir / "sarif-sec.json"
        verdict_out = self.tmp_dir / "verdict-sec.json"

        code, stdout, _ = _invoke_cli_captured(
            [
                "--cwd",
                str(self.tmp_dir),
                "--junit",
                str(junit_out),
                "--sarif",
                str(sarif_out),
                "--verdict-out",
                str(verdict_out),
                "--mock-stream",
                str(stream),
            ]
        )
        self.assertEqual(code, runner.EXIT_BLOCK)

        all_outputs = [
            stdout,
            junit_out.read_text(encoding="utf-8"),
            sarif_out.read_text(encoding="utf-8"),
            verdict_out.read_text(encoding="utf-8"),
        ]
        raw_secrets = [syn_ant, syn_ghp, syn_aws, syn_gapi, syn_bearer, syn_db, "MIIEvA"]
        for blob in all_outputs:
            self.assertIn("[REDACTED_SECRET]", blob)
            self.assertNotIn("\x1b[", blob)
            for secret in raw_secrets:
                self.assertNotIn(secret, blob)

    # ------------------------------------------------------------------
    # 5. SARIF relative-path traversal rejection
    # ------------------------------------------------------------------
    def test_sarif_relative_path_normalization_and_traversal_rejection(self) -> None:
        self.assertEqual(
            runner.normalize_relative_artifact_uri("src/app.ts"), "src/app.ts"
        )
        # Direct valid normalization
        self.assertEqual(
            runner.normalize_relative_artifact_uri("./src/nested/file.py"),
            "src/nested/file.py",
        )

        # Every traversal / absolute / scheme path must raise ValueError
        forbidden_paths = [
            "../etc/passwd",
            "src/../../etc/passwd",
            "/etc/passwd",
            "\\etc\\passwd",
            "C:\\Windows\\win.ini",
            "file:///etc/passwd",
            "",
            "   ",
            "src/file\x00.ts",
        ]
        for bad_path in forbidden_paths:
            with self.assertRaises(ValueError, msg=f"Should reject: {bad_path!r}"):
                runner.normalize_relative_artifact_uri(bad_path)

        # End-to-end mock stream with traversal file fails closed with EXIT_INVALID (2)
        traversal_verdict = {
            "verdict": "BLOCK",
            "summary": "Bad file path in defect.",
            "defects": [
                {
                    "id": "t-1",
                    "ruleId": "CF-PATH-001",
                    "severity": "error",
                    "title": "Traversal attempt",
                    "message": "Escapes workspace root.",
                    "file": "../../etc/passwd",
                    "line": 1,
                }
            ],
        }
        stream = _write_ndjson(
            self.tmp_dir / "traversal.ndjson",
            [{"type": "result", "response": json.dumps(traversal_verdict), "usage": {}}],
        )
        sarif_out = self.tmp_dir / "sarif-traversal.json"
        code, _, _ = _invoke_cli_captured(
            [
                "--cwd",
                str(self.tmp_dir),
                "--sarif",
                str(sarif_out),
                "--mock-stream",
                str(stream),
            ]
        )
        self.assertEqual(code, runner.EXIT_INVALID)
        sarif_text = sarif_out.read_text(encoding="utf-8")
        sarif_doc = json.loads(sarif_text)
        self.assertNotIn("../../etc/passwd", sarif_text)
        self.assertEqual(sarif_doc["runs"][0]["results"][0]["ruleId"], "CF-CI-VERDICT-INVALID")
        self.assertNotIn("locations", sarif_doc["runs"][0]["results"][0])

    # ------------------------------------------------------------------
    # 6. Live child Popen process-group termination & process error (6)
    # ------------------------------------------------------------------
    def test_live_child_process_group_terminated_on_turn_breaker(self) -> None:
        fake_agy = self.tmp_dir / "fake_agy.py"
        fake_agy.write_text(
            "#!/usr/bin/env python3\n"
            "import json, os, sys, time\n"
            "assert '--sandbox' in sys.argv\n"
            "assert '--dangerously-skip-permissions' not in sys.argv\n"
            "assert os.environ.get('DISABLE_TELEMETRY') == '1'\n"
            "print(json.dumps({'type': 'init', 'conversation_id': 'live-1'}), flush=True)\n"
            "for i in range(1, 20):\n"
            "    print(json.dumps({'type': 'step_update', 'step_index': i}), flush=True)\n"
            "    time.sleep(0.02)\n"
            "time.sleep(30)\n",
            encoding="utf-8",
        )
        fake_agy.chmod(0o755)

        code, stdout, stderr = _invoke_cli_captured(
            [
                "--prompt",
                "Run live bounded check",
                "--cwd",
                str(self.tmp_dir),
                "--max-turns",
                "2",
                "--max-seconds",
                "10",
            ],
            agy_bin=str(fake_agy),
        )
        self.assertEqual(code, runner.EXIT_MAX_TURNS, stderr)
        data = json.loads(stdout)
        self.assertEqual(data["breaker"]["ruleId"], "CF-CI-TURNS")
        self.assertEqual(data["metrics"]["turnsUsed"], 3)

    def test_missing_agy_binary_returns_exit_6(self) -> None:
        sarif_out = self.tmp_dir / "sarif-missing-bin.json"
        code, _, _ = _invoke_cli_captured(
            [
                "--prompt",
                "Run live check",
                "--cwd",
                str(self.tmp_dir),
                "--sarif",
                str(sarif_out),
            ],
            agy_bin=str(self.tmp_dir / "nonexistent-agy-binary"),
        )
        self.assertEqual(code, runner.EXIT_PROCESS_ERR)
        sarif = json.loads(sarif_out.read_text(encoding="utf-8"))
        self.assertEqual(sarif["runs"][0]["results"][0]["ruleId"], "CF-CI-PROCESS-ERROR")

    def test_live_child_crash_without_verdict_returns_exit_6(self) -> None:
        crashing_agy = self.tmp_dir / "crashing_agy.py"
        crashing_agy.write_text(
            "#!/usr/bin/env python3\n"
            "import sys\n"
            "sys.stderr.write('simulated crash\\n')\n"
            "raise SystemExit(17)\n",
            encoding="utf-8",
        )
        crashing_agy.chmod(0o755)
        junit_out = self.tmp_dir / "junit-crash.xml"
        code, _, _ = _invoke_cli_captured(
            [
                "--prompt",
                "Run crash check",
                "--cwd",
                str(self.tmp_dir),
                "--junit",
                str(junit_out),
            ],
            agy_bin=str(crashing_agy),
        )
        self.assertEqual(code, runner.EXIT_PROCESS_ERR)
        root = ET.fromstring(junit_out.read_bytes())
        err = root.find(".//testcase[@name='verdict-schema-and-status']/error")
        assert err is not None
        self.assertEqual(err.attrib["type"], "PROCESS_ERROR")

    def test_live_single_flush_multiline_burst_trips_breakers_immediately(self) -> None:
        # Emit init + 3 turns in ONE write+flush, then sleep 10s.
        # Under --max-turns 2, must exit EXIT_MAX_TURNS (3) in < 3s (never stall to timeout).
        burst_turns_agy = self.tmp_dir / "burst_turns_agy.py"
        burst_turns_agy.write_text(
            "#!/usr/bin/env python3\n"
            "import json, sys, time\n"
            "payload = ''.join([\n"
            "    json.dumps({'type': 'init', 'conversation_id': 'burst-turns'}) + '\\n',\n"
            "    json.dumps({'type': 'step_update', 'step_index': 1}) + '\\n',\n"
            "    json.dumps({'type': 'step_update', 'step_index': 2}) + '\\n',\n"
            "    json.dumps({'type': 'step_update', 'step_index': 3}) + '\\n',\n"
            "])\n"
            "sys.stdout.write(payload)\n"
            "sys.stdout.flush()\n"
            "time.sleep(10)\n",
            encoding="utf-8",
        )
        burst_turns_agy.chmod(0o755)

        t0 = time.monotonic()
        code, stdout, stderr = _invoke_cli_captured(
            [
                "--prompt",
                "Check single-flush turn burst",
                "--cwd",
                str(self.tmp_dir),
                "--max-turns",
                "2",
                "--max-seconds",
                "10",
            ],
            agy_bin=str(burst_turns_agy),
        )
        elapsed = time.monotonic() - t0
        self.assertEqual(code, runner.EXIT_MAX_TURNS, stderr)
        self.assertLess(elapsed, 3.0, f"Stalled instead of tripping immediately ({elapsed:.2f}s)")
        self.assertEqual(json.loads(stdout)["breaker"]["ruleId"], "CF-CI-TURNS")

        # Also verify single-flush multi-line budget burst trips EXIT_MAX_BUDGET (5) in < 3s.
        burst_budget_agy = self.tmp_dir / "burst_budget_agy.py"
        burst_budget_agy.write_text(
            "#!/usr/bin/env python3\n"
            "import json, sys, time\n"
            "payload = ''.join([\n"
            "    json.dumps({'type': 'init', 'conversation_id': 'burst-budget'}) + '\\n',\n"
            "    json.dumps({'type': 'step_update', 'step_index': 1, 'usage_delta': {'input_tokens': 100000, 'output_tokens': 250000}}) + '\\n',\n"
            "])\n"
            "sys.stdout.write(payload)\n"
            "sys.stdout.flush()\n"
            "time.sleep(10)\n",
            encoding="utf-8",
        )
        burst_budget_agy.chmod(0o755)

        t1 = time.monotonic()
        code_b, stdout_b, stderr_b = _invoke_cli_captured(
            [
                "--prompt",
                "Check single-flush budget burst",
                "--cwd",
                str(self.tmp_dir),
                "--model",
                "gemini-2.5-pro",
                "--max-turns",
                "5",
                "--max-seconds",
                "10",
                "--max-budget-usd",
                "1.50",
            ],
            agy_bin=str(burst_budget_agy),
        )
        elapsed_b = time.monotonic() - t1
        self.assertEqual(code_b, runner.EXIT_MAX_BUDGET, stderr_b)
        self.assertLess(elapsed_b, 3.0, f"Budget burst stalled ({elapsed_b:.2f}s)")
        self.assertEqual(json.loads(stdout_b)["breaker"]["ruleId"], "CF-CI-BUDGET")

    def test_live_large_stderr_over_100kib_does_not_deadlock(self) -> None:
        noisy_agy = self.tmp_dir / "noisy_stderr_agy.py"
        noisy_agy.write_text(
            "#!/usr/bin/env python3\n"
            "import json, sys\n"
            "# Write > 100 KiB to stderr (exceeds 64 KiB OS pipe buffer)\n"
            "sys.stderr.write(('DIAGNOSTIC-LINE-' + ('X' * 112) + '\\n') * 1024)\n"
            "sys.stderr.flush()\n"
            "verdict = {'verdict': 'SHIP', 'summary': 'Passed after noisy stderr.', 'defects': []}\n"
            "sys.stdout.write(json.dumps({'type': 'init', 'conversation_id': 'noisy-1'}) + '\\n')\n"
            "sys.stdout.write(json.dumps({'type': 'step_update', 'step_index': 1}) + '\\n')\n"
            "sys.stdout.write(json.dumps({'type': 'result', 'response': json.dumps(verdict), 'usage': {'input_tokens': 1000, 'output_tokens': 200}}) + '\\n')\n"
            "sys.stdout.flush()\n",
            encoding="utf-8",
        )
        noisy_agy.chmod(0o755)

        t0 = time.monotonic()
        code, stdout, stderr = _invoke_cli_captured(
            [
                "--prompt",
                "Verify >100 KiB stderr drain",
                "--cwd",
                str(self.tmp_dir),
                "--max-turns",
                "5",
                "--max-seconds",
                "10",
            ],
            agy_bin=str(noisy_agy),
        )
        elapsed = time.monotonic() - t0
        self.assertEqual(code, runner.EXIT_SHIP, stderr)
        self.assertLess(elapsed, 5.0)
        self.assertEqual(json.loads(stdout)["verdict"], "SHIP")

    def test_validate_output_path_rejects_intermediate_symlink_ancestor(self) -> None:
        real_dir = self.tmp_dir / "real_reports"
        real_dir.mkdir()
        (real_dir / "existing_sub").mkdir()
        link_dir = self.tmp_dir / "symlink_reports"
        link_dir.symlink_to(real_dir)

        # Non-existent deeper subdirectory under a symlinked ancestor
        with self.assertRaises(ValueError):
            runner.validate_output_path(
                str(link_dir / "nested" / "deep" / "junit.xml"), "--junit"
            )

        # Existing subdirectory accessed through a symlinked intermediate ancestor
        with self.assertRaises(ValueError):
            runner.validate_output_path(
                str(link_dir / "existing_sub" / "sarif.json"), "--sarif"
            )

        # End-to-end CLI rejects intermediate symlink ancestor with EXIT_INVALID (2)
        code, _, stderr = _invoke_cli_captured(
            [
                "--prompt",
                "Check symlink ancestor rejection",
                "--cwd",
                str(self.tmp_dir),
                "--sarif",
                str(link_dir / "nested" / "cf-sarif.json"),
                "--dry-run",
            ]
        )
        self.assertEqual(code, runner.EXIT_INVALID)
        self.assertIn("symlink", stderr.lower())

    def test_subprocess_cli_invocation_directly(self) -> None:
        proc = subprocess.run(
            [
                sys.executable,
                str(RUNNER_PATH),
                "--prompt",
                "Smoke check",
                "--cwd",
                str(self.tmp_dir),
                "--dry-run",
            ],
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertEqual(proc.returncode, 0, proc.stderr)
        parsed = json.loads(proc.stdout)
        self.assertTrue(parsed["dryRun"])
        self.assertIn("--sandbox", parsed["argv"])

    # ------------------------------------------------------------------
    # 7. GitHub Actions PR gate template least-privilege checks
    # ------------------------------------------------------------------
    def test_github_pr_gate_workflow_least_privilege_contract(self) -> None:
        self.assertTrue(WORKFLOW_PATH.is_file(), "templates/github/cf-pr-gate.yml must exist")
        wf = WORKFLOW_PATH.read_text(encoding="utf-8")

        # Trigger: strictly pull_request, NEVER pull_request_target
        self.assertIn("pull_request:", wf)
        self.assertNotIn("pull_request_target", wf)

        # Least-privilege permissions
        self.assertIn("permissions:", wf)
        self.assertIn("contents: read", wf)
        self.assertIn("security-events: write", wf)
        self.assertIn("pull-requests: read", wf)
        self.assertNotIn("contents: write", wf)
        self.assertNotIn("write-all", wf)

        # Runner invocation with explicit caps and zero unsafe flags
        self.assertIn("python3 scripts/cf-ci-runner.py", wf)
        self.assertIn("--max-turns", wf)
        self.assertIn("--max-seconds", wf)
        self.assertIn("--max-budget-usd", wf)
        self.assertIn("--junit", wf)
        self.assertIn("--sarif", wf)
        self.assertNotIn("--dangerously-skip-permissions", wf)
        self.assertNotIn("gh pr merge", wf)
        self.assertNotIn("git push", wf)

        # Artifact & SARIF uploads always run
        self.assertIn("github/codeql-action/upload-sarif@v3", wf)
        self.assertIn("actions/upload-artifact@v4", wf)
        self.assertGreaterEqual(wf.count("if: always()"), 2)


if __name__ == "__main__":
    unittest.main()
