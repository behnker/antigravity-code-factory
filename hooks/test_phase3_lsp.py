"""Deterministic validation tests for the opt-in code-factory-lsp companion plugin.

Verifies Spec Section 3.2 & Section 5 contracts:
- plugin.json manifest metadata
- mcp_config.json schema, scoped mcpServers.<name>.variables, zero top-level
  variables, and zero reserved ${PLUGIN_ROOT}/${PLUGIN_DATA} env duplication
- skills/cf-code-intel/SKILL.md YAML frontmatter and required guidance
- README.md symlink enablement & Antigravity verification instructions
- scripts/check-lsp-prereqs.sh syntax (bash -n), executable bit, read-only
  behavior, and --json / --strict / human output under empty and mocked PATHs.
"""

from __future__ import annotations

import json
import os
import re
import stat
import subprocess
import tempfile
import unittest
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
LSP_PLUGIN_DIR = REPO_ROOT / "plugins" / "code-factory-lsp"
PLUGIN_JSON = LSP_PLUGIN_DIR / "plugin.json"
MCP_CONFIG_JSON = LSP_PLUGIN_DIR / "mcp_config.json"
SKILL_MD = LSP_PLUGIN_DIR / "skills" / "cf-code-intel" / "SKILL.md"
README_MD = LSP_PLUGIN_DIR / "README.md"
PREREQ_SCRIPT = LSP_PLUGIN_DIR / "scripts" / "check-lsp-prereqs.sh"

PLACEHOLDER_RE = re.compile(r"\$\{([A-Za-z_][A-Za-z0-9_]*)\}")
RAW_ENV_RE = re.compile(r"(?<!\$)\$(?!\{)[A-Za-z_][A-Za-z0-9_]*")
RESERVED_PLUGIN_VARS = {"PLUGIN_ROOT", "PLUGIN_DATA", "CLAUDE_PLUGIN_ROOT"}


def _make_executable(bin_dir: Path, name: str) -> Path:
    path = bin_dir / name
    path.write_text("#!/bin/sh\nexit 0\n", encoding="utf-8")
    path.chmod(path.stat().st_mode | stat.S_IXUSR | stat.S_IXGRP | stat.S_IXOTH)
    return path


class TestCodeFactoryLspManifests(unittest.TestCase):
    def test_plugin_json_schema_and_version(self) -> None:
        self.assertTrue(PLUGIN_JSON.is_file(), f"Missing {PLUGIN_JSON}")
        data = json.loads(PLUGIN_JSON.read_text(encoding="utf-8"))
        self.assertEqual(data.get("name"), "code-factory-lsp")
        self.assertEqual(data.get("version"), "3.2.0")
        self.assertTrue(data.get("displayName"))
        self.assertTrue(data.get("description"))
        self.assertIn("author", data)
        self.assertIn("homepage", data)
        self.assertIn("repository", data)

    def test_mcp_config_schema_and_scoped_variables(self) -> None:
        self.assertTrue(MCP_CONFIG_JSON.is_file(), f"Missing {MCP_CONFIG_JSON}")
        data = json.loads(MCP_CONFIG_JSON.read_text(encoding="utf-8"))

        # Must never declare top-level variables (Antigravity requires per-server scoping).
        self.assertNotIn("variables", data)
        self.assertIn("mcpServers", data)
        servers = data["mcpServers"]
        self.assertIsInstance(servers, dict)

        expected_servers = {"lsp-typescript", "lsp-python", "lsp-go", "ast-grep"}
        self.assertEqual(set(servers.keys()), expected_servers)

        # Secondary runtimes ship disabled by default so missing binaries do not break startup.
        self.assertTrue(servers["lsp-python"].get("disabled") is True)
        self.assertTrue(servers["lsp-go"].get("disabled") is True)
        self.assertNotEqual(servers["lsp-typescript"].get("disabled"), True)
        self.assertNotEqual(servers["ast-grep"].get("disabled"), True)

        for server_name, cfg in servers.items():
            self.assertIsInstance(cfg.get("command"), str)
            self.assertTrue(cfg["command"])
            args = cfg.get("args", [])
            self.assertIsInstance(args, list)

            # Never duplicate reserved PLUGIN_ROOT / PLUGIN_DATA in env.
            env_map = cfg.get("env", {})
            self.assertIsInstance(env_map, dict)
            for env_key, env_val in env_map.items():
                self.assertNotIn(
                    env_key,
                    RESERVED_PLUGIN_VARS,
                    f"{server_name} must not duplicate reserved env key {env_key}",
                )
                for placeholder in PLACEHOLDER_RE.findall(str(env_val)):
                    self.assertNotIn(
                        placeholder,
                        RESERVED_PLUGIN_VARS,
                        f"{server_name} env must not reference reserved ${{{placeholder}}}",
                    )

            # Collect all ${VAR} placeholders in command/args/cwd/env and ensure scoped declaration.
            declared_vars = cfg.get("variables", {})
            self.assertIsInstance(declared_vars, dict)

            fields_to_scan = [cfg["command"], *args]
            if "cwd" in cfg:
                fields_to_scan.append(cfg["cwd"])
            fields_to_scan.extend(str(v) for v in env_map.values())

            used_vars: set[str] = set()
            for token in fields_to_scan:
                self.assertIsNone(
                    RAW_ENV_RE.search(token),
                    f"{server_name} contains raw unbraced OS env var in {token!r}",
                )
                for var_name in PLACEHOLDER_RE.findall(token):
                    used_vars.add(var_name)
                    if var_name not in RESERVED_PLUGIN_VARS:
                        self.assertIn(
                            var_name,
                            declared_vars,
                            f"{server_name} uses ${{{var_name}}} without scoped variables entry",
                        )

            for var_name, meta in declared_vars.items():
                self.assertNotIn(var_name, RESERVED_PLUGIN_VARS)
                self.assertIsInstance(meta, dict)
                self.assertTrue(meta.get("description"))
                self.assertIsInstance(meta.get("required"), bool)
                self.assertIn(var_name, used_vars)

        # Verify WORKSPACE_ROOT is declared on all three LSP servers.
        for lsp_server in ("lsp-typescript", "lsp-python", "lsp-go"):
            ws_var = servers[lsp_server]["variables"]["WORKSPACE_ROOT"]
            self.assertTrue(ws_var["required"])

    def test_skill_frontmatter_and_guidance(self) -> None:
        self.assertTrue(SKILL_MD.is_file(), f"Missing {SKILL_MD}")
        text = SKILL_MD.read_text(encoding="utf-8")
        match = re.match(r"^---\n(.*?)\n---\n", text, flags=re.DOTALL)
        self.assertIsNotNone(match, "SKILL.md must begin with valid YAML frontmatter")
        frontmatter = match.group(1)
        self.assertRegex(frontmatter, r"(?m)^name:\s*cf-code-intel\s*$")
        self.assertRegex(frontmatter, r"(?m)^description:\s*\S+")

        for required_term in (
            "goToDefinition",
            "findReferences",
            "hover",
            "diagnostics",
            "ast-grep",
            "check-lsp-prereqs.sh",
            "Fallback",
        ):
            self.assertIn(required_term, text)

    def test_readme_documents_symlink_and_mcp_verification(self) -> None:
        self.assertTrue(README_MD.is_file(), f"Missing {README_MD}")
        text = README_MD.read_text(encoding="utf-8")
        self.assertIn("ln -s", text)
        self.assertIn("~/.gemini/config/plugins/code-factory-lsp", text)
        self.assertIn("Additional Options (...) > MCP Servers", text)
        self.assertIn("check-lsp-prereqs.sh", text)
        self.assertIn("commit SHA", text)


class TestCheckLspPrereqsScript(unittest.TestCase):
    def test_script_executable_and_bash_syntax_valid(self) -> None:
        self.assertTrue(PREREQ_SCRIPT.is_file(), f"Missing {PREREQ_SCRIPT}")
        self.assertTrue(
            os.access(PREREQ_SCRIPT, os.X_OK),
            "check-lsp-prereqs.sh must have executable permission (+x)",
        )
        proc = subprocess.run(
            ["/bin/bash", "-n", str(PREREQ_SCRIPT)],
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertEqual(proc.returncode, 0, f"bash -n failed:\n{proc.stderr}")

    def test_empty_path_json_and_zero_host_mutation(self) -> None:
        with tempfile.TemporaryDirectory() as tmpdir:
            tmp_path = Path(tmpdir)
            before_entries = sorted(p.name for p in tmp_path.iterdir())
            proc = subprocess.run(
                ["/bin/bash", str(PREREQ_SCRIPT), "--json"],
                cwd=tmp_path,
                env={"PATH": "", "HOME": tmpdir},
                capture_output=True,
                text=True,
                check=False,
            )
            after_entries = sorted(p.name for p in tmp_path.iterdir())

            self.assertEqual(proc.returncode, 0, f"stderr: {proc.stderr}")
            self.assertEqual(before_entries, after_entries, "Doctor script mutated host dir")

            payload = json.loads(proc.stdout)
            self.assertTrue(payload["ok"])
            self.assertEqual(payload["readyServers"], [])
            self.assertEqual(
                set(payload["missingServers"]),
                {"lsp-typescript", "lsp-python", "lsp-go", "ast-grep"},
            )
            self.assertGreaterEqual(len(payload["binaries"]), 6)

            by_name = {entry["name"]: entry for entry in payload["binaries"]}
            for required_bin in (
                "mcp-language-server",
                "vtsls",
                "pyright-langserver",
                "gopls",
                "ast-grep",
                "uvx",
            ):
                self.assertIn(required_bin, by_name)
                entry = by_name[required_bin]
                self.assertFalse(entry["found"])
                self.assertEqual(entry["path"], "")
                self.assertTrue(entry["license"])
                self.assertTrue(entry["installHint"])

    def test_empty_path_strict_mode_exits_one(self) -> None:
        proc = subprocess.run(
            ["/bin/bash", str(PREREQ_SCRIPT), "--json", "--strict"],
            env={"PATH": ""},
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertEqual(proc.returncode, 1)
        payload = json.loads(proc.stdout)
        self.assertFalse(payload["ok"])
        self.assertEqual(payload["readyServers"], [])

    def test_mocked_all_binaries_present_in_temp_path(self) -> None:
        with tempfile.TemporaryDirectory() as tmpdir:
            tmp_path = Path(tmpdir)
            bin_dir = tmp_path / "bin"
            work_dir = tmp_path / "work"
            bin_dir.mkdir()
            work_dir.mkdir()

            expected_bins = (
                "mcp-language-server",
                "vtsls",
                "pyright-langserver",
                "gopls",
                "ast-grep",
                "uvx",
                "npx",
            )
            for name in expected_bins:
                _make_executable(bin_dir, name)

            proc = subprocess.run(
                ["/bin/bash", str(PREREQ_SCRIPT), "--json", "--strict"],
                cwd=work_dir,
                env={"PATH": str(bin_dir), "HOME": str(work_dir)},
                capture_output=True,
                text=True,
                check=False,
            )
            self.assertEqual(proc.returncode, 0, f"stderr: {proc.stderr}")
            self.assertEqual(list(work_dir.iterdir()), [], "Doctor script created files")

            payload = json.loads(proc.stdout)
            self.assertTrue(payload["ok"])
            self.assertEqual(
                set(payload["readyServers"]),
                {"lsp-typescript", "lsp-python", "lsp-go", "ast-grep"},
            )
            self.assertEqual(payload["missingServers"], [])

            by_name = {entry["name"]: entry for entry in payload["binaries"]}
            for name in expected_bins:
                self.assertTrue(by_name[name]["found"])
                self.assertEqual(by_name[name]["path"], str(bin_dir / name))

    def test_alternate_binary_aliases_tsls_and_sg(self) -> None:
        with tempfile.TemporaryDirectory() as tmpdir:
            bin_dir = Path(tmpdir)
            for name in ("mcp-language-server", "typescript-language-server", "sg", "uvx"):
                _make_executable(bin_dir, name)

            proc = subprocess.run(
                ["/bin/bash", str(PREREQ_SCRIPT), "--json", "--strict"],
                env={"PATH": str(bin_dir)},
                capture_output=True,
                text=True,
                check=False,
            )
            self.assertEqual(proc.returncode, 0, f"stderr: {proc.stderr}")
            payload = json.loads(proc.stdout)
            self.assertTrue(payload["ok"])
            self.assertEqual(set(payload["readyServers"]), {"lsp-typescript", "ast-grep"})
            self.assertEqual(set(payload["missingServers"]), {"lsp-python", "lsp-go"})

            by_name = {entry["name"]: entry for entry in payload["binaries"]}
            self.assertTrue(by_name["vtsls"]["found"])
            self.assertEqual(by_name["vtsls"]["matchedBinary"], "typescript-language-server")
            self.assertTrue(by_name["ast-grep"]["found"])
            self.assertEqual(by_name["ast-grep"]["matchedBinary"], "sg")

    def test_human_output_help_and_unknown_flag(self) -> None:
        help_proc = subprocess.run(
            ["/bin/bash", str(PREREQ_SCRIPT), "--help"],
            env={"PATH": ""},
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertEqual(help_proc.returncode, 0)
        self.assertIn("Usage:", help_proc.stdout)

        human_proc = subprocess.run(
            ["/bin/bash", str(PREREQ_SCRIPT)],
            env={"PATH": ""},
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertEqual(human_proc.returncode, 0)
        self.assertIn("[MISSING]", human_proc.stdout)
        self.assertIn("Install manually:", human_proc.stdout)

        bad_proc = subprocess.run(
            ["/bin/bash", str(PREREQ_SCRIPT), "--bogus"],
            env={"PATH": ""},
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertEqual(bad_proc.returncode, 2)
        self.assertIn("unknown option", bad_proc.stderr)


if __name__ == "__main__":
    unittest.main()
