"""Tests for scripts/check_docs_sync.py (docs drift gate).

Runs in the standard `python3 -m unittest discover -s hooks` suite so that any
drift between the repo inventory and README.md / .memory/architecture.md fails
the normal verification gate.
"""

from __future__ import annotations

import importlib.util
import json
import tempfile
import unittest
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
_SPEC = importlib.util.spec_from_file_location(
    "check_docs_sync", REPO_ROOT / "scripts" / "check_docs_sync.py"
)
docs_sync = importlib.util.module_from_spec(_SPEC)
_SPEC.loader.exec_module(docs_sync)


def build_fixture(root: Path, *, version="1.2.0", skills=("cf-alpha", "cf-beta")) -> None:
    (root / ".memory" / "decisions").mkdir(parents=True)
    (root / "agents").mkdir()
    (root / "hooks").mkdir()
    (root / "plugin.json").write_text(json.dumps({"version": version}), encoding="utf-8")
    for skill in skills:
        (root / "skills" / skill).mkdir(parents=True)
        (root / "skills" / skill / "SKILL.md").write_text("x", encoding="utf-8")
    (root / "agents" / "cf-tester.md").write_text("x", encoding="utf-8")
    (root / "hooks" / "gate.py").write_text("x", encoding="utf-8")
    (root / "hooks.json").write_text(
        json.dumps(
            {
                "fx-gate": {
                    "PreToolUse": [
                        {"matcher": "run_command",
                         "hooks": [{"type": "command", "command": "python3 ./hooks/gate.py"}]}
                    ]
                }
            }
        ),
        encoding="utf-8",
    )
    (root / ".memory" / "decisions" / "0002-first.md").write_text(
        "# ADR\n\n**Status:** Accepted\n", encoding="utf-8"
    )
    names = " ".join(f"`{s}`" for s in skills)
    (root / "README.md").write_text(
        f"# Fixture\n\nPlugin v{version} with {len(skills)}-skill pipeline, "
        f"1 subagent persona, 1-hook, 1-event engine.\n\n"
        f"## Structure\n{names} `cf-tester` `hooks/gate.py`\n",
        encoding="utf-8",
    )
    (root / ".memory" / "architecture.md").write_text(
        "# Architecture\n\n## 1. Overview\n"
        f"Plugin `v{version}`: {len(skills)} skills, 1 subagent persona, 1 hook across "
        "1 lifecycle event, 0 courses.\n\n## 2. Inventory\n"
        f"{docs_sync.BLOCK_START}\n{docs_sync.BLOCK_END}\n\n"
        f"{names} `cf-tester` `hooks/gate.py` 0002-first.md\n",
        encoding="utf-8",
    )
    docs_sync.write_block(root)


class RealRepoDocsInSync(unittest.TestCase):
    def test_readme_and_architecture_match_repo(self):
        problems = docs_sync.check(REPO_ROOT)
        self.assertEqual(
            problems,
            [],
            "Docs drifted from the repo. Run `python3 scripts/check_docs_sync.py --write`, "
            "then update README.md / .memory/architecture.md prose:\n  "
            + "\n  ".join(problems),
        )


class FixtureDrift(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.root = Path(self._tmp.name)
        build_fixture(self.root)

    def tearDown(self):
        self._tmp.cleanup()

    def test_clean_fixture_passes(self):
        self.assertEqual(docs_sync.check(self.root), [])

    def test_version_bump_flags_stale_docs(self):
        (self.root / "plugin.json").write_text(json.dumps({"version": "2.0.0"}), encoding="utf-8")
        problems = "\n".join(docs_sync.check(self.root))
        self.assertIn("stale version v1.2.0", problems)
        self.assertIn("inventory block is stale", problems)

    def test_new_skill_flags_counts_and_names(self):
        (self.root / "skills" / "cf-gamma").mkdir()
        (self.root / "skills" / "cf-gamma" / "SKILL.md").write_text("x", encoding="utf-8")
        problems = "\n".join(docs_sync.check(self.root))
        self.assertIn("claims 2 skills, but the repo has 3", problems)
        self.assertIn("does not mention `cf-gamma`", problems)

    def test_removed_skill_flags_phantom_reference(self):
        (self.root / "skills" / "cf-beta" / "SKILL.md").unlink()
        problems = "\n".join(docs_sync.check(self.root))
        self.assertIn("mentions `cf-beta`, which no longer exists", problems)

    def test_new_adr_must_be_linked(self):
        (self.root / ".memory" / "decisions" / "0003-second.md").write_text(
            "**Status:** Proposed\n", encoding="utf-8"
        )
        problems = "\n".join(docs_sync.check(self.root))
        self.assertIn("does not mention `0003-second.md`", problems)

    def test_write_block_is_idempotent(self):
        self.assertFalse(docs_sync.write_block(self.root))

    def test_phase3_surfaces_collected_without_inflating_root_skills(self):
        (self.root / "mcp-apps" / "mission-control").mkdir(parents=True)
        (self.root / "mcp-apps" / "mission-control" / "package.json").write_text(
            json.dumps({"name": "mission-control"}), encoding="utf-8"
        )
        (self.root / "plugins" / "code-factory-lsp" / "skills" / "cf-code-intel").mkdir(
            parents=True
        )
        (self.root / "plugins" / "code-factory-lsp" / "plugin.json").write_text(
            json.dumps({"name": "code-factory-lsp"}), encoding="utf-8"
        )
        (
            self.root
            / "plugins"
            / "code-factory-lsp"
            / "skills"
            / "cf-code-intel"
            / "SKILL.md"
        ).write_text("# cf-code-intel\n", encoding="utf-8")
        (self.root / "scripts").mkdir(exist_ok=True)
        (self.root / "scripts" / "cf-ci-runner.py").write_text("# ci\n", encoding="utf-8")

        inv = docs_sync.collect_inventory(self.root)
        # Companion skill must NOT inflate base skills count (still 2)
        self.assertEqual(len(inv["skills"]), 2)
        self.assertEqual(inv["mcp_apps"], ["mission-control"])
        self.assertEqual(inv["companion_plugins"], ["code-factory-lsp"])
        self.assertEqual(inv["companion_skills"], ["cf-code-intel"])
        self.assertEqual(inv["ci_runners"], ["scripts/cf-ci-runner.py"])

        # Omitting Phase 3 surfaces from docs must flag drift
        problems = "\n".join(docs_sync.check(self.root))
        self.assertIn("does not mention `mission-control`", problems)
        self.assertIn("does not mention `code-factory-lsp`", problems)
        self.assertIn("does not mention `cf-code-intel`", problems)
        self.assertIn("does not mention `scripts/cf-ci-runner.py`", problems)


class ChangeReviewGate(unittest.TestCase):
    def test_surface_paths(self):
        for path in (
            "plugin.json",
            "hooks/stop-gate.py",
            "skills/cf-x/SKILL.md",
            ".memory/decisions/0012-x.md",
            "academy/src/app/api/x/route.ts",
            "workflows/cf-qa-gate/workflow.py",
            "mcp_config.json",
            "mcp-apps/mission-control/package.json",
            "mcp-apps/mission-control/src/server.ts",
            "plugins/code-factory-lsp/plugin.json",
            "plugins/code-factory-lsp/mcp_config.json",
            "plugins/code-factory-lsp/skills/cf-code-intel/SKILL.md",
            "plugins/code-factory-lsp/scripts/check-lsp-prereqs.sh",
            "scripts/cf-ci-runner.py",
            "templates/github/cf-pr-gate.yml",
        ):
            self.assertTrue(docs_sync.is_surface_path(path), path)
        for path in (
            "hooks/test_v3_hooks.py",
            "academy/src/components/X.tsx",
            ".memory/handover.md",
            "skills/cf-x/references/a.md",
            "mcp-apps/mission-control/tests/server.test.ts",
            "mcp-apps/mission-control/dist/app.html",
        ):
            self.assertFalse(docs_sync.is_surface_path(path), path)

    def test_review_required_unless_docs_touched(self):
        self.assertEqual(docs_sync.review_required(["plugin.json"]), ["plugin.json"])
        self.assertEqual(docs_sync.review_required(["plugin.json", "README.md"]), [])
        self.assertEqual(docs_sync.review_required(["academy/src/components/X.tsx"]), [])


if __name__ == "__main__":
    unittest.main()
