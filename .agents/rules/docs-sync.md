# Docs-Sync Invariant (README.md & .memory/architecture.md)

Both docs must always describe the repo as it is. Treat them as part of every change, not a wrap-up chore.

- **Trigger:** You add, remove, rename or materially change anything in `plugin.json` (version), `hooks.json`, `hooks/*.py`, `rules/AGENTS.md`, `agents/`, `skills/*/SKILL.md`, `sidecars/`, `workflows/`, `.memory/decisions/` (new ADR or status change), or the Academy surface (`academy/package.json`, `academy/src/app/`, `academy/content/courses/*/course.json`, major modules).
- **In the same change:**
  1. Run `python3 scripts/check_docs_sync.py --write` to regenerate the inventory block in `.memory/architecture.md`.
  2. Update the prose: the README intro and Structure, and the architecture §1 Overview, §3 Tech Stack and §4 Modules. Counts, versions and names must match.
  3. Run `python3 scripts/check_docs_sync.py --changed`. It must print `OK` before you report the task done, open a PR, or run `cf-handover`.
- **Never** hand-edit the generated block between `docs-sync:inventory` markers, and never weaken the checker to make it pass. Fix the docs instead.
- If a change is purely internal and the docs remain accurate, say so explicitly in your summary ("docs reviewed — no update needed").
