#!/usr/bin/env python3
"""Docs-sync gate for README.md and .memory/architecture.md.

Builds the real inventory from the filesystem (plugin.json, hooks.json,
skills/, agents/, sidecars/, workflows/, .memory/decisions/, academy/) and
fails when the two docs drift from it.

Usage:
  python3 scripts/check_docs_sync.py            # check (exit 1 on drift)
  python3 scripts/check_docs_sync.py --write    # regenerate architecture inventory block
  python3 scripts/check_docs_sync.py --changed  # also require a docs review when the plugin/app surface changed
  python3 scripts/check_docs_sync.py --staged   # same as --changed, but only staged files (pre-commit)

Pure Python 3 stdlib. No network access.
"""

from __future__ import annotations

import argparse
import fnmatch
import json
import re
import subprocess
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
README = "README.md"
ARCHITECTURE = ".memory/architecture.md"

BLOCK_START = "<!-- docs-sync:inventory:start -->"
BLOCK_END = "<!-- docs-sync:inventory:end -->"

# Paths that change the documented surface. Editing them means README.md and
# .memory/architecture.md must be looked at in the same change.
SURFACE_PATTERNS = (
    "plugin.json",
    "mcp_config.json",
    "mcp-apps/*/package.json",
    "mcp-apps/*/src/*",
    "plugins/code-factory-lsp/plugin.json",
    "plugins/code-factory-lsp/mcp_config.json",
    "plugins/code-factory-lsp/skills/*/SKILL.md",
    "plugins/code-factory-lsp/scripts/*",
    "scripts/cf-ci-runner.py",
    "templates/github/cf-pr-gate.yml",
    "hooks.json",
    "hooks/*.py",
    "rules/AGENTS.md",
    "agents/*.md",
    "skills/*/SKILL.md",
    "sidecars/*",
    "sidecars/*/*",
    "workflows/*",
    "workflows/*/*",
    ".memory/decisions/*.md",
    "academy/package.json",
    "academy/next.config.ts",
    "academy/src/app/*",
    "academy/src/app/*/*",
    "academy/src/app/*/*/*",
    "academy/src/app/*/*/*/*",
    "academy/content/courses/*/course.json",
)
SURFACE_EXCLUDES = ("hooks/test_*.py", "*/__pycache__/*", "*.pyc")

HTTP_METHOD_RE = re.compile(
    r"export\s+(?:async\s+)?(?:function|const)\s+(GET|POST|PUT|PATCH|DELETE)\b"
)
STATUS_RE = re.compile(r"^\*\*Status:\*\*\s*([A-Za-z]+)", re.MULTILINE)

# Count claims checked in the README intro and the architecture overview.
COUNT_PATTERNS = {
    "skills": re.compile(
        r"\b(\d+)(?:-skill\b|\s+(?:SDLC\s+|workflow\s+|`cf-\*`\s+)*skills\b)", re.I
    ),
    "agents": re.compile(
        r"\b(\d+)\s+(?:least-privilege\s+|custom\s+)?(?:subagent|agent)\s+personas?\b",
        re.I,
    ),
    "hooks": re.compile(r"\b(\d+)[- ](?:named\s+)?hooks?\b", re.I),
    "events": re.compile(r"\b(\d+)[- ](?:lifecycle\s+)?events?\b", re.I),
    "courses": re.compile(r"\b(\d+)\s+(?:live\s+)?courses\b", re.I),
}
REQUIRED_CLAIMS = ("skills", "agents", "hooks", "events")
SEMVER_CLAIM_RE = re.compile(r"\bv(\d+\.\d+\.\d+)\b")
CF_TOKEN_RE = re.compile(r"(?<![\w/.-])cf-[a-z0-9]+(?:-[a-z0-9]+)*")
HOOK_SCRIPT_RE = re.compile(r"hooks/([A-Za-z0-9_-]+\.py)")


# --------------------------------------------------------------------------- #
# Inventory
# --------------------------------------------------------------------------- #
def collect_inventory(root: Path = REPO_ROOT) -> dict:
    plugin = json.loads((root / "plugin.json").read_text(encoding="utf-8"))
    hooks_cfg = json.loads((root / "hooks.json").read_text(encoding="utf-8"))

    hooks = []
    for name, events in hooks_cfg.items():
        for event, entries in events.items():
            for entry in entries:
                commands = [entry] + list(entry.get("hooks", []))
                for cmd in commands:
                    match = HOOK_SCRIPT_RE.search(cmd.get("command", ""))
                    if match:
                        hooks.append(
                            {
                                "name": name,
                                "event": event,
                                "script": match.group(1),
                                "enabled": cmd.get("enabled", entry.get("enabled", True)),
                            }
                        )

    def subdirs_with(parent: str, marker: str) -> list[str]:
        base = root / parent
        if not base.is_dir():
            return []
        return sorted(p.name for p in base.iterdir() if (p / marker).is_file())

    adrs = []
    decisions = root / ".memory" / "decisions"
    if decisions.is_dir():
        for path in sorted(decisions.glob("*.md")):
            if path.name.startswith("0001-"):  # template
                continue
            status = STATUS_RE.search(path.read_text(encoding="utf-8"))
            adrs.append({"file": path.name, "status": status.group(1) if status else "Unknown"})

    courses = []
    course_root = root / "academy" / "content" / "courses"
    if course_root.is_dir():
        for path in sorted(course_root.glob("*/course.json")):
            data = json.loads(path.read_text(encoding="utf-8"))
            courses.append({"slug": path.parent.name, "number": data.get("number")})
        courses.sort(key=lambda c: (str(c["number"]), c["slug"]))

    routes = []
    api_root = root / "academy" / "src" / "app" / "api"
    if api_root.is_dir():
        for path in sorted(api_root.rglob("route.ts")):
            rel = path.parent.relative_to(api_root.parent).as_posix()
            methods = sorted(set(HTTP_METHOD_RE.findall(path.read_text(encoding="utf-8"))))
            routes.append({"path": "/" + rel, "methods": methods})

    companion_skills: list[str] = []
    plugins_root = root / "plugins"
    if plugins_root.is_dir():
        companion_skills = sorted(
            p.parent.name for p in plugins_root.glob("*/skills/*/SKILL.md") if p.is_file()
        )

    ci_runners: list[str] = []
    ci_runner_path = root / "scripts" / "cf-ci-runner.py"
    if ci_runner_path.is_file():
        ci_runners.append("scripts/cf-ci-runner.py")

    return {
        "version": plugin["version"],
        "skills": subdirs_with("skills", "SKILL.md"),
        "agents": sorted(p.stem for p in (root / "agents").glob("*.md")),
        "hooks": hooks,
        "events": sorted({h["event"] for h in hooks}),
        "sidecars": subdirs_with("sidecars", "sidecar.json"),
        "workflows": subdirs_with("workflows", "workflow.json"),
        "mcp_apps": subdirs_with("mcp-apps", "package.json"),
        "companion_plugins": subdirs_with("plugins", "plugin.json"),
        "companion_skills": companion_skills,
        "ci_runners": ci_runners,
        "adrs": adrs,
        "courses": courses,
        "routes": routes,
    }


def render_inventory_block(inv: dict) -> str:
    def code(items):
        return ", ".join(f"`{i}`" for i in items) or "_none_"

    hook_lines = "\n".join(
        f"  - `{h['name']}` → `{h['event']}` (`hooks/{h['script']}`)"
        + ("" if h["enabled"] else " — **disabled**")
        for h in inv["hooks"]
    )
    adr_lines = "\n".join(
        f"  - [{a['file']}](./decisions/{a['file']}) — {a['status']}" for a in inv["adrs"]
    )
    course_items = [
        f"{c['number']} {c['slug']}" if c["number"] is not None else c["slug"]
        for c in inv["courses"]
    ]
    route_items = [f"{'/'.join(r['methods']) or '?'} {r['path']}" for r in inv["routes"]]
    companion_plugins = inv.get("companion_plugins", [])
    companion_skills = inv.get("companion_skills", [])
    mcp_apps = inv.get("mcp_apps", [])
    ci_runners = inv.get("ci_runners", [])

    companion_suffix = f" (skills: {code(companion_skills)})" if companion_skills else ""

    lines = [
        BLOCK_START,
        "_Generated by `python3 scripts/check_docs_sync.py --write`; do not edit by hand._",
        "",
        f"- **Plugin version:** `{inv['version']}`",
        f"- **Skills ({len(inv['skills'])}):** {code(inv['skills'])}",
        f"- **Subagent personas ({len(inv['agents'])}):** {code(inv['agents'])}",
        f"- **Hooks ({len(inv['hooks'])} across {len(inv['events'])} events: "
        f"{', '.join(inv['events'])}):**",
        hook_lines,
        f"- **Sidecars ({len(inv['sidecars'])}):** {code(inv['sidecars'])}",
        f"- **Workflows ({len(inv['workflows'])}):** {code(inv['workflows'])}",
        f"- **MCP Apps ({len(mcp_apps)}):** {code(mcp_apps)}",
        f"- **Companion plugins ({len(companion_plugins)}):** {code(companion_plugins)}{companion_suffix}",
        f"- **Headless CI runners ({len(ci_runners)}):** {code(ci_runners)}",
        f"- **Academy courses ({len(inv['courses'])}):** {code(course_items)}",
        f"- **Academy API routes ({len(inv['routes'])}):** {code(route_items)}",
        f"- **ADRs ({len(inv['adrs'])}):**",
        adr_lines,
        BLOCK_END,
    ]
    return "\n".join(line for line in lines if line is not None)


# --------------------------------------------------------------------------- #
# Checks
# --------------------------------------------------------------------------- #
def section(text: str, start_heading: str, *, until_prefix: str = "## ") -> str:
    """Return the text from `start_heading` up to the next heading with `until_prefix`."""
    idx = text.find(start_heading)
    if idx == -1:
        return ""
    rest = text[idx + len(start_heading):]
    nxt = re.search(rf"^{re.escape(until_prefix)}", rest, re.MULTILINE)
    return rest[: nxt.start()] if nxt else rest


def readme_intro(text: str) -> str:
    idx = text.find("\n## ")
    return text if idx == -1 else text[:idx]


def check_claims(label: str, text: str, inv: dict, *, required=REQUIRED_CLAIMS) -> list[str]:
    problems = []
    expected = {
        "skills": len(inv["skills"]),
        "agents": len(inv["agents"]),
        "hooks": len(inv["hooks"]),
        "events": len(inv["events"]),
        "courses": len(inv["courses"]),
    }
    for key, pattern in COUNT_PATTERNS.items():
        found = [int(m) for m in pattern.findall(text)]
        for value in found:
            if value != expected[key]:
                problems.append(
                    f"{label}: claims {value} {key}, but the repo has {expected[key]}."
                )
        if key in required and not found:
            problems.append(f"{label}: missing a '{expected[key]} {key}' claim.")

    versions = SEMVER_CLAIM_RE.findall(text)
    if inv["version"] not in versions:
        problems.append(f"{label}: does not state the current plugin version v{inv['version']}.")
    for v in sorted(set(versions) - {inv["version"]}):
        problems.append(f"{label}: mentions stale version v{v} (current is v{inv['version']}).")
    return problems


def check_names(
    label: str, text: str, inv: dict, *, include_adrs: bool, root: Path = REPO_ROOT
) -> list[str]:
    problems = []
    required = (
        inv["skills"]
        + inv["agents"]
        + inv["workflows"]
        + inv["sidecars"]
        + inv.get("mcp_apps", [])
        + inv.get("companion_plugins", [])
        + inv.get("companion_skills", [])
        + inv.get("ci_runners", [])
        + [h["script"] for h in inv["hooks"]]
    )
    if include_adrs:
        required += [a["file"] for a in inv["adrs"]]
    for name in required:
        if name not in text:
            problems.append(f"{label}: does not mention `{name}`.")

    known_cf = (
        set(inv["skills"])
        | set(inv["agents"])
        | set(inv["workflows"])
        | set(inv.get("companion_skills", []))
        | {Path(runner).stem for runner in inv.get("ci_runners", [])}
        | {"cf-code-intel", "cf-ci-runner", "cf-pr-gate"}
    )
    for token in sorted(set(CF_TOKEN_RE.findall(text)) - known_cf):
        problems.append(f"{label}: mentions `{token}`, which no longer exists.")

    for script in sorted(set(HOOK_SCRIPT_RE.findall(text))):
        if not (root / "hooks" / script).is_file():
            problems.append(f"{label}: mentions `hooks/{script}`, which no longer exists.")
    return problems


def check(root: Path = REPO_ROOT) -> list[str]:
    inv = collect_inventory(root)
    problems: list[str] = []

    readme_path, arch_path = root / README, root / ARCHITECTURE
    for path in (readme_path, arch_path):
        if not path.is_file():
            problems.append(f"{path.relative_to(root)}: file is missing.")
    if problems:
        return problems

    readme = readme_path.read_text(encoding="utf-8")
    arch = arch_path.read_text(encoding="utf-8")

    problems += check_claims(f"{README} (intro)", readme_intro(readme), inv)
    problems += check_names(README, readme, inv, include_adrs=False, root=root)

    overview = section(arch, "## 1. Overview")
    if not overview:
        problems.append(f"{ARCHITECTURE}: missing '## 1. Overview' section.")
    else:
        problems += check_claims(
            f"{ARCHITECTURE} (overview)", overview, inv, required=REQUIRED_CLAIMS + ("courses",)
        )
    problems += check_names(ARCHITECTURE, arch, inv, include_adrs=True, root=root)

    expected_block = render_inventory_block(inv)
    start, end = arch.find(BLOCK_START), arch.find(BLOCK_END)
    if start == -1 or end == -1:
        problems.append(f"{ARCHITECTURE}: inventory block markers are missing.")
    elif arch[start: end + len(BLOCK_END)] != expected_block:
        problems.append(
            f"{ARCHITECTURE}: inventory block is stale "
            "(run `python3 scripts/check_docs_sync.py --write`, then review the prose)."
        )
    return problems


def write_block(root: Path = REPO_ROOT) -> bool:
    arch_path = root / ARCHITECTURE
    arch = arch_path.read_text(encoding="utf-8")
    block = render_inventory_block(collect_inventory(root))
    start, end = arch.find(BLOCK_START), arch.find(BLOCK_END)
    if start == -1 or end == -1:
        raise SystemExit(f"{ARCHITECTURE}: add the inventory markers first.")
    updated = arch[:start] + block + arch[end + len(BLOCK_END):]
    if updated == arch:
        return False
    arch_path.write_text(updated, encoding="utf-8")
    return True


# --------------------------------------------------------------------------- #
# Change-review gate
# --------------------------------------------------------------------------- #
def is_surface_path(path: str) -> bool:
    if any(fnmatch.fnmatch(path, pat) for pat in SURFACE_EXCLUDES):
        return False
    return any(fnmatch.fnmatch(path, pat) for pat in SURFACE_PATTERNS)


def review_required(changed: list[str]) -> list[str]:
    """Return surface paths that changed without a matching docs change."""
    if README in changed or ARCHITECTURE in changed:
        return []
    return sorted(p for p in changed if is_surface_path(p))


def git_changed_files(root: Path, staged: bool) -> list[str]:
    def run(*args: str) -> list[str]:
        out = subprocess.run(
            ["git", "--no-pager", *args],
            cwd=root,
            capture_output=True,
            text=True,
            timeout=5,
            check=True,
        ).stdout
        return [line.strip() for line in out.splitlines() if line.strip()]

    if staged:
        return run("diff", "--cached", "--name-only")
    tracked = run("diff", "--name-only", "HEAD")
    untracked = run("ls-files", "--others", "--exclude-standard")
    return sorted(set(tracked) | set(untracked))


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    group = parser.add_mutually_exclusive_group()
    group.add_argument("--write", action="store_true", help="regenerate the inventory block")
    group.add_argument("--changed", action="store_true", help="also gate on working-tree changes")
    group.add_argument("--staged", action="store_true", help="also gate on staged changes")
    args = parser.parse_args(argv)

    if args.write:
        changed = write_block(REPO_ROOT)
        print(f"[docs-sync] inventory block {'updated' if changed else 'already current'}.")

    problems = check(REPO_ROOT)

    if args.changed or args.staged:
        pending = review_required(git_changed_files(REPO_ROOT, staged=args.staged))
        if pending:
            problems.append(
                "Surface files changed without a README.md or .memory/architecture.md update. "
                "Review both docs (update them, or touch them to confirm they are still accurate):\n    "
                + "\n    ".join(pending)
            )

    if problems:
        print("[docs-sync] FAIL — docs are out of sync with the repo:")
        for p in problems:
            print(f"  - {p}")
        return 1
    print("[docs-sync] OK — README.md and .memory/architecture.md match the repo inventory.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
