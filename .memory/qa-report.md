# Stage 4 Dual-Axis Evaluation (`cf-eval`) — `code-factory` `v3.7.0` (Modern Web Guidance Integration & Course 14 `native-first-web`)

**Date:** 2026-12-09  
**Pass:** Pass 2 (Re-verification after Pass 1 `BLOCK` remediation)  
**Spec:** [`plans/modern-web-guidance-integration-spec.md`](file:///Users/ralphb/Projects_Personal/Project_Antigravity/plans/modern-web-guidance-integration-spec.md)  
**ADR:** [`0016-modern-web-guidance-plugin-and-pinned-gate-adapter.md`](file:///Users/ralphb/Projects_Personal/Project_Antigravity/.memory/decisions/0016-modern-web-guidance-plugin-and-pinned-gate-adapter.md)  
**Rubric:** [`skills/cf-eval/references/eval-rubric.md`](file:///Users/ralphb/Projects_Personal/Project_Antigravity/skills/cf-eval/references/eval-rubric.md)  
**Branch Reviewed:** `feat/v3.7.0-modern-web-guidance` vs `main` (`56c25a0`) in a clean, decoupled `cf-reviewer` context (`53abfa33`).  
**Verdict:** **`SHIP`** *(Pass 1 blocking defects **`B1`** and **`B2`**, plus non-blocking **`N1`–`N6`**, verified closed with zero regressions.)*

---

## Executive Dual-Axis Scorecard (Pass 2)

| Axis | Dimension | Status | Evidence Summary |
| :--- | :--- | :---: | :--- |
| **Axis 1** | **Security, Supply Chain & Telemetry** | **PASS** | `mwg-adapter.mjs` pins `modern-web-guidance@1.0.4` (`Apache-2.0` / `CC-BY-4.0`, `0` third-party npm deps, SHA-512 verified, `installed.name === MWG_PACKAGE`), enforces Node `>= 22`, `cwd` confinement, and `DISABLE_TELEMETRY=1` (`DEBUG_MWG_TELEMETRY` scrubbed); `hooks/hitl-gate.py` enforces `force_ask` on `mwg-adapter.mjs setup`; `scripts/cf-ci-runner.py` forces `DISABLE_TELEMETRY="1"` and scrubs `DEBUG_MWG_TELEMETRY`; `workflows/cf-qa-gate/workflow.py` uses `shell=False` and skips cleanly on `MWG_NOT_INSTALLED`. |
| **Axis 1** | **Context Budget & Zero-Dep Invariants** | **PASS** | `rules/AGENTS.md` is `10,075 B <= 10,240 B` (`+0 B` over `main`); `0` new npm/PyPI dependencies in plugin root or `academy/package.json`; `22` root skills unchanged; `11/11` `skills-lock.json` OK; `[docs-sync] OK`. |
| **Axis 1** | **Academy Course 14 & WCAG 2.2 AA** | **PASS** | **`B1` closed:** `InteractiveMicroLab.tsx:2819-2835` adds `tabIndex={0}`, `aria-label`, and `:focus-visible` ring on `<pre>` + `role="group"` on Keep/Drop verdicts (`0` blocking Axe violations at `375px`, `768px`, `1440px`). **`B2` closed:** Human-approved `mwg-adapter.mjs setup` + live `CF_MWG_INTEGRATION=1` verified `status: "PASS"`, `scannedFileCount: 38`, `totalFindings: 0`, matching `course.json:376`. |
| **Axis 2** | **Trajectory, Dogfooding & Anti-Gaming** | **PASS** | Real `academy/src` `toSorted()` upgrades (`FourDomainShowcase.tsx:69`, `repository.ts:104`); `MWG Legacy-Scan Anti-Gaming` trigger added to `eval-rubric.md`; Course 14 (`native-triage-lab`) + updated `14 -> 15` / `3.6.0 -> 3.7.0` assertions match spec §3.4 & Task 5. |

---

## 1. Pass 1 Defects Closure

| ID | Pass 1 Finding | Pass 2 Verification Evidence | Status |
|---|---|---|---|
| **`B1`** | Course 14 `native-triage-lab` `<pre>` blocks threw `5` serious `[scrollable-region-focusable]` Axe errors (`4` at `375px`, `1` at `768px`) at `InteractiveMicroLab.tsx:2819`. | Added `tabIndex={0}`, `aria-label`, and `focus-visible:ring-2 focus-visible:ring-cyan-glow`. Live Playwright + Axe on Course 14 (`375px`, `768px`, `1440px`) confirmed `0` blocking violations, `0px` overflow, and `0` console/page/Mermaid errors. | **CLOSED** |
| **`B2`** | Out-of-repo cache unpopulated (`S2` exit `2`) and `course.json:376` used synthetic pseudo-JSON. | Ran human-approved `mwg-adapter.mjs setup` into `~/.cache/code-factory/mwg/1.0.4`, verified live `CF_MWG_INTEGRATION=1` (`10/10` pass; `totalFindings: 0`, `scannedFileCount: 38`), and updated `course.json:376` with real verified JSON. | **CLOSED** |

---

## 2. Independent Verification Matrix (Pass 2)

| Oracle | Result | Observed Output |
|---|---|---|
| **S1 & S2 (MWG Adapter + Node Suites)** | **PASS** | `CF_MWG_INTEGRATION=1 node --test skills/cf-next-verify/scripts/*.test.mjs`: `10/10` pass. Live `mwg-adapter.mjs legacy-scan --target academy/src --json`: exit `0`, `telemetryDisabled: true`, `totalFindings: 0`. All other plugin Node suites: `114` pass, `4` opt-in `CF_DESIGNMD_INTEGRATION` skipped, `0` fail (`181` total: `177` pass, `4` skipped with `CF_MWG_INTEGRATION=1`). |
| **S3 (`unittest`)** | **PASS** | `python3 -m unittest discover -s hooks -p "test_*.py"`: `151/151` pass. |
| **S4 (`validate_workflows.py`)** | **PASS** | `2/2` valid (`cf-implement-spec`, `cf-qa-gate` with `mwg_legacy_scan`). |
| **S5 (`ruff check`)** | **PASS** | `All checks passed!` (`0` errors). |
| **S6 (`check_docs_sync.py`)** | **PASS** | `[docs-sync] OK — README.md and .memory/architecture.md match the repo inventory.` |
| **S7 (`AGENTS.md` / lock)** | **PASS** | `wc -c rules/AGENTS.md` = `10,075 B <= 10,240 B` (`+0 B`); `verify_skills_lock.py` `11/11 ok`; `0` new deps. |
| **S8 (`verify-stack.sh` + `pnpm audit`)** | **PASS** | `6/6` pass (`tsc`, `next lint` 0 warnings, `205/205` Vitest across `11` files, `micro-lab-engine.ts` `99.51%`, `schemas.ts` `99.68%`, `depcruise` `0` violations across `52` modules, `next build` `7/7` routes / `98` resources / `15` courses); `pnpm audit --audit-level=high`: `0` High/Critical. |
| **S9 (`verify:map --a11y` + Live Course 14)** | **PASS** | `18/18` pass across `375/768/1440px` + live Course 14 `native-triage-lab` `375/768/1440px` `0` blocking Axe issues. |
