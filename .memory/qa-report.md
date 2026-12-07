# Stage 4 Pass 2 Dual-Axis Evaluation (`cf-eval`) — `code-factory` `v3.3.0` ("DESIGN.md Design Contracts")

**Date:** 2026-12-07  
**Spec:** [`plans/design-md-integration-spec.md`](file:///Users/ralphb/Projects_Personal/Project_Antigravity/plans/design-md-integration-spec.md) (§1–§9 + §10 Addendum A1–A6)  
**ADR:** [`0010-design-md-contracts-and-pinned-upstream-adapter.md`](file:///Users/ralphb/Projects_Personal/Project_Antigravity/.memory/decisions/0010-design-md-contracts-and-pinned-upstream-adapter.md) (incl. 2026-12-06 Addendum)  
**Invariants:** [`rules/AGENTS.md`](file:///Users/ralphb/Projects_Personal/Project_Antigravity/rules/AGENTS.md) · [`.agents/rules/academy-invariants.md`](file:///Users/ralphb/Projects_Personal/Project_Antigravity/.agents/rules/academy-invariants.md) · [`.agents/rules/docs-sync.md`](file:///Users/ralphb/Projects_Personal/Project_Antigravity/.agents/rules/docs-sync.md)  
**Baseline Reviewed:** Uncommitted working tree (`43` modified, `18` untracked) vs `HEAD` `3e5a861` (clean decoupled Stage 4 Pass 2 `cf-reviewer` context; only `.memory/qa-report.md` modified by reviewer)  
**Verdict:** **`SHIP`** *(All Pass 1 blocking defects **`B1`–`B3`** and targeted observations **`N1`–`N2`**, **`N4`**, **`N6`** are verified closed with regression tests and fresh oracle runs; zero remaining blockers.)*

---

## Executive Dual-Axis Scorecard

| Axis | Dimension | Pass 1 | Pass 2 | Evidence Summary |
| :--- | :--- | :---: | :---: | :--- |
| **Axis 1** | **Upstream Adapter (`designmd-adapter.mjs`, §3.1, A1)** | FAIL (`B2`) | **PASS** | `assertAuditReport` (`designmd-adapter.mjs:553-568`) fails closed on offline/error JSON or missing `vulnerabilities`/`metadata.vulnerabilities`; ancestor symlink walk in `confinePath(..., { mustExist: false })` (`:155-180`) closes `N1`; `--json` no-op flag (`:676`) closes `N6`; `36/36` integration tests + live offline `npm audit` probe pass. |
| **Axis 1** | **Bridge, Composite Contrast & Prose Lint (§3.2–§3.5, S1–S4, S11)** | PASS | **PASS** | Deterministic sorted JSON bridge, `x-cf-*` validation, 16-step sRGB composite contrast (`3.58` FAIL / `8.13` PASS), byte-identical `tokens.template.json` S11 baseline, `validate-tokens.mjs --design-md` prose lint (`S4`), `70/70` non-integration + `36/36` integration Node tests pass. |
| **Axis 1** | **`cf-qa-gate` Design Gate & `skills-lock.json` (§3.6–§3.7, S5–S7)** | PASS | **PASS** | `workflow.py` validates `design_md_base_ref`, uses `argv` only (`shell=False`), skips on `DESIGNMD_NOT_INSTALLED`, fails closed otherwise (`2/2` workflows valid). `verify_skills_lock.py --json` verifies `6/6` entries (`sha256-tree-v1`) cleanly. |
| **Axis 1** | **Vendored Attribution, Docs A2–A5, Version `3.3.0`, Context & Deps (§3.8, §10)** | PASS | **PASS** | `3` references + `3` fixtures attributed; A2–A5 greps pass; `plugin.json`, `README.md`, `.memory/architecture.md`, `rules/AGENTS.md`, `generated-plugin-version.ts` all at `3.3.0`; `rules/AGENTS.md` = `9,802 B <= 10,240 B`; `academy/package.json` unchanged; `academy/pnpm-workspace.yaml` only adds human-approved `cross-spawn: "^7.1.1"` (`7.1.2`); `0` High/Critical CVEs. |
| **Axis 1** | **Academy Course 10, `glass-contrast-lab` & A6 (§5, A6)** | FAIL (`B1`) | **PASS** | Course 10 snippets/checklists/prompts use `--config design/tokens.json` and backticked `diff ... --json` (`course.json:120,312,401,441`); B1 regression guard (`design-contracts.test.tsx:655-709`) + `158/158` Vitest + `tsc` + `next lint` + `depcruise` (`51/139`, `0` violations) + live `18/18` 3-viewport `verify:map` on `:3117` pass. |
| **Axis 2** | **Trajectory, Assertion-Tamper (A4), Known Deviations & HITL Compliance** | FAIL (`B3`) | **PASS** | `hooks/hitl-gate.py:76-83` and `academy/src/lib/hitl-evaluator.ts:62-69` now enforce `force_ask` on `designmd-adapter.mjs setup` and `verify_skills_lock.py --update` (`129/129` Python, `12/12` HITL Vitest); zero assertion tampering in B1/A4 edits; zero `@ts-ignore`/`eslint-disable`/`it.skip`/secrets. |

---

## 1. Pass 1 Blocking Defects — Remediation Verification

### `B1` — Course 10 CLI invocations & `designmd-adapter.mjs --json` — **CLOSED**
- **Verified Fixes:**
  - [`academy/content/courses/design-contracts/course.json:120`](file:///Users/ralphb/Projects_Personal/Project_Antigravity/academy/content/courses/design-contracts/course.json#L120): `node skills/cf-design-tokens/scripts/generate-tokens.mjs --config design/tokens.json`
  - [`academy/content/courses/design-contracts/course.json:401`](file:///Users/ralphb/Projects_Personal/Project_Antigravity/academy/content/courses/design-contracts/course.json#L401): ``2. `node skills/cf-design-tokens/scripts/generate-tokens.mjs --config design/tokens.json --json`.``
  - [`academy/content/courses/design-contracts/course.json:312`](file:///Users/ralphb/Projects_Personal/Project_Antigravity/academy/content/courses/design-contracts/course.json#L312) & [`:441`](file:///Users/ralphb/Projects_Personal/Project_Antigravity/academy/content/courses/design-contracts/course.json#L441): backticked `designmd-adapter.mjs diff ... --json` invocations.
  - [`skills/cf-design-tokens/scripts/designmd-adapter.mjs:676`](file:///Users/ralphb/Projects_Personal/Project_Antigravity/skills/cf-design-tokens/scripts/designmd-adapter.mjs#L676) (`parseArgs`): accepts `--json` cleanly across JSON-emitting subcommands (`designmd.test.mjs:208`).
  - [`academy/tests/design-contracts.test.tsx:655-709`](file:///Users/ralphb/Projects_Personal/Project_Antigravity/academy/tests/design-contracts.test.tsx#L655-L709): parses every `cf-design-tokens` CLI invocation extracted from Course 10 (`>= 11` invocations) through the real `parseArgs()` function of each script.
- **Fresh Verification:**
  - Live `GET http://localhost:3117/api/courses?limit=20&offset=0` confirmed the running Academy build serves Course 10 (`total: 11, number: 10`) with the updated `--config design/tokens.json` and backticked `--json` strings.
  - Executed `node skills/cf-design-tokens/scripts/designmd-adapter.mjs diff --base skills/cf-design-tokens/scripts/fixtures/atmospheric-glass.DESIGN.md --head skills/cf-design-tokens/scripts/fixtures/atmospheric-glass.fixed.DESIGN.md --json` (exit `0`, `{"verdict": "SHIP", ...}`) and `node skills/cf-design-tokens/scripts/generate-tokens.mjs --config skills/cf-design-tokens/resources/tokens.template.json` (exit `0`).

### `B2` — Fail-closed offline/error `npm audit` handling — **CLOSED**
- **Verified Fixes:**
  - [`skills/cf-design-tokens/scripts/designmd-adapter.mjs:553-568`](file:///Users/ralphb/Projects_Personal/Project_Antigravity/skills/cf-design-tokens/scripts/designmd-adapter.mjs#L553-L568) (`assertAuditReport`) throws `DESIGNMD_INTEGRITY_MISMATCH` if `audit` is not a plain object, if `audit.error !== undefined`, or if `vulnerabilities` / `metadata` / `metadata.vulnerabilities` are missing.
  - [`skills/cf-design-tokens/scripts/designmd-adapter.mjs:486-495`](file:///Users/ralphb/Projects_Personal/Project_Antigravity/skills/cf-design-tokens/scripts/designmd-adapter.mjs#L486-L495) (`evaluateAudit`) and [`:621`](file:///Users/ralphb/Projects_Personal/Project_Antigravity/skills/cf-design-tokens/scripts/designmd-adapter.mjs#L621) (`runSetup`) both enforce `assertAuditReport`.
  - [`skills/cf-design-tokens/scripts/designmd.test.mjs:388-393,435-463`](file:///Users/ralphb/Projects_Personal/Project_Antigravity/skills/cf-design-tokens/scripts/designmd.test.mjs#L388-L393) tests empty `{}` and offline/ECONNREFUSED error JSON in both `evaluateAudit` and `runSetup`.
- **Fresh Verification:**
  - Executed real `npm audit --json --prefix <tmp>` with `npm_config_registry=http://127.0.0.1:1` (exited `1` with `{ message: "... ECONNREFUSED ...", error: ... }`), fed directly to `evaluateAudit` (`{"pass": false, "blocking": [{"id": "audit-error", ...}]}`) and `assertAuditReport` (threw `DESIGNMD_INTEGRITY_MISMATCH`).

### `B3` — `PreToolUse` HITL `force_ask` for `designmd setup` and `skills-lock --update` — **CLOSED**
- **Verified Fixes:**
  - [`hooks/hitl-gate.py:76-83`](file:///Users/ralphb/Projects_Personal/Project_Antigravity/hooks/hitl-gate.py#L76-L83) adds `"code-factory designmd setup"` (`(?:\S*/)?designmd-adapter\.mjs\s+setup(?:\s|$)`) and `"skills-lock update"` (`(?:\S*/)?verify_skills_lock\.py\b[^\n;&|]*\s--update(?:\s|=|$)`) to `HIGH_IMPACT_PATTERNS` (`13` rules).
  - [`academy/src/lib/hitl-evaluator.ts:62-69`](file:///Users/ralphb/Projects_Personal/Project_Antigravity/academy/src/lib/hitl-evaluator.ts#L62-L69) maintains exact regex and label parity (`13` rules).
  - [`hooks/test_hitl_gate.py:171-174`](file:///Users/ralphb/Projects_Personal/Project_Antigravity/hooks/test_hitl_gate.py#L171-L174) and [`academy/tests/hitl-evaluator.test.ts:54-55`](file:///Users/ralphb/Projects_Personal/Project_Antigravity/academy/tests/hitl-evaluator.test.ts#L54-L55) test both rules (`setup`, `--update`, `--root . --update=...`), alongside `test_cli_stdin_stdout_contract_and_arg_key_preservation` (`hooks/test_hitl_gate.py:187-230`).
- **Fresh Verification:**
  - `hooks/test_hitl_gate.py` passes inside the `129/129` Python unittest run; `academy/tests/hitl-evaluator.test.ts` passes `12/12` tests.
  - Additionally, launching a shell command containing those exact CLI strings triggered Antigravity's live `PreToolUse` permission prompt (timed out after 60s without circumvention), directly confirming the active hook enforces confirmation. `academy/src/data/generated-repo-manifest.json` (`syncedAt: 2026-12-07T17:27:06.830Z`) includes both new patterns in the synced `hooks/hitl-gate.py` snapshot.

---

## 2. Pass 1 Observations Status & Remaining Non-Blocking Notes

- **`N1` (Closed):** [`skills/cf-design-tokens/scripts/designmd-adapter.mjs:155-180`](file:///Users/ralphb/Projects_Personal/Project_Antigravity/skills/cf-design-tokens/scripts/designmd-adapter.mjs#L155-L180) now walks up via `lstatSync` to the nearest existing ancestor before `realpathSync` and catches dangling symlinks; regression test verified at [`skills/cf-design-tokens/scripts/designmd.test.mjs:245-252`](file:///Users/ralphb/Projects_Personal/Project_Antigravity/skills/cf-design-tokens/scripts/designmd.test.mjs#L245-L252).
- **`N2` (Closed):** [`academy/content/courses/pro-setup-playbook/course.json:439`](file:///Users/ralphb/Projects_Personal/Project_Antigravity/academy/content/courses/pro-setup-playbook/course.json#L439) comment updated to `# {"checked": 6, "errors": [], "status": "ok"}`, matching `python3 hooks/verify_skills_lock.py --json`.
- **`N6` (Closed):** `--json` accepted cleanly across `designmd-adapter.mjs` subcommands ([`:676`](file:///Users/ralphb/Projects_Personal/Project_Antigravity/skills/cf-design-tokens/scripts/designmd-adapter.mjs#L676)).
- **`N3` (Non-Blocking, Verified):** Inspected coordinator screenshots [`final_step_25.png`](file:///Users/ralphb/.gemini/antigravity/brain/8c5d80c9-878c-4a22-8796-62b715d5a5d2/browser_evidence/15ed1f63-182d-45bd-b718-59544a078a88/final_step_25.png) and [`final_step_44.png`](file:///Users/ralphb/.gemini/antigravity/brain/8c5d80c9-878c-4a22-8796-62b715d5a5d2/browser_evidence/15ed1f63-182d-45bd-b718-59544a078a88/final_step_44.png) (both 1440px renders look crisp with zero layout artifacts; `step_35_shot_1_glass-lab-375-reloaded.png` was not stored under `browser_evidence/15ed1f63-182d-45bd-b718-59544a078a88/`), confirmed [`InteractiveMicroLab.tsx:1583,1603`](file:///Users/ralphb/Projects_Personal/Project_Antigravity/academy/src/components/InteractiveMicroLab.tsx#L1583) stacks swatch footers below `sm`, and re-ran live `run-verify-map.mjs --all-viewports` (`18/18` PASS, `horizontalOverflowPx: 0` at `375x812`, `768x1024`, `1440x900`). Shared `LabHeader` [`InteractiveMicroLab.tsx:88`](file:///Users/ralphb/Projects_Personal/Project_Antigravity/academy/src/components/InteractiveMicroLab.tsx#L88) still displays `"Lab Passed"` when `isCompleted` is true after `Reset Lab` (non-blocking, consistent across all 7 labs).
- **`N4` (Non-Blocking):** [`.memory/tasks.md:11`](file:///Users/ralphb/Projects_Personal/Project_Antigravity/.memory/tasks.md#L11) accurately records Stage 4 Pass 2 pending sign-off; check off `[x]` when committing/merging `v3.3.0`.
- **`N5` (Non-Blocking):** `validate-tokens.mjs --dir academy/src --ignore generated --json` flags 7 pre-existing `tailwind-arbitrary-size` findings in untouched `academy/src/components/three/`; `academy/src/components --ignore three` (`19` files) and `academy/src/lib` (`7` files) both pass with `0` violations.
- **`N7` (Non-Blocking):** [`academy/src/lib/hitl-evaluator.ts:443`](file:///Users/ralphb/Projects_Personal/Project_Antigravity/academy/src/lib/hitl-evaluator.ts#L443) JSDoc comment still reads *"all 11 high-impact rules"* (now 13 rules).
- **`N8` (Non-Blocking):** `designmd-adapter.mjs export ... --json` accepts `--json` as a no-op ([`:676`](file:///Users/ralphb/Projects_Personal/Project_Antigravity/skills/cf-design-tokens/scripts/designmd-adapter.mjs#L676)) while still emitting raw CSS/DTCG stdout.

---

## 3. Axis 2 Trajectory, A4 Assertion-Tamper & Hygiene Audit

- **A4 Assertion-Tamper Audit:**
  - [`academy/tests/design-contracts.test.tsx:655-709`](file:///Users/ralphb/Projects_Personal/Project_Antigravity/academy/tests/design-contracts.test.tsx#L655-L709) adds a new `describe("Course 10 taught CLI invocations (QA B1 regression guard)")` block without modifying or weakening any existing assertion.
  - [`skills/cf-design-tokens/scripts/designmd.test.mjs:388-393,435-463`](file:///Users/ralphb/Projects_Personal/Project_Antigravity/skills/cf-design-tokens/scripts/designmd.test.mjs#L388-L393) tightens `evaluateAudit({})` from fail-open `true` to fail-closed `false` (explicit QA `B2` security remediation) and adds an offline `runSetup` test.
  - Earlier P5 test edits ([`api-routes.test.ts`](file:///Users/ralphb/Projects_Personal/Project_Antigravity/academy/tests/api-routes.test.ts), [`micro-lab-and-media.test.tsx`](file:///Users/ralphb/Projects_Personal/Project_Antigravity/academy/tests/micro-lab-and-media.test.tsx), [`schemas-and-prompts.test.ts`](file:///Users/ralphb/Projects_Personal/Project_Antigravity/academy/tests/schemas-and-prompts.test.ts)) remain spec-justified and non-weakening.
- **Dependencies, Suppressions & Secrets:**
  - `git diff HEAD -- academy/package.json` is empty (`0` changes).
  - [`academy/pnpm-workspace.yaml:9`](file:///Users/ralphb/Projects_Personal/Project_Antigravity/academy/pnpm-workspace.yaml#L9) adds only the human-approved `cross-spawn: "^7.1.1"` (`7.1.2` in [`academy/pnpm-lock.yaml`](file:///Users/ralphb/Projects_Personal/Project_Antigravity/academy/pnpm-lock.yaml)).
  - Diff and untracked scan across all `43` modified + `18` untracked files found `0` `@ts-ignore`/`@ts-nocheck`/`@ts-expect-error`, `0` `eslint-disable`, `0` `it.skip`/`describe.skip`, and `0` secret-like literals.

---

## 4. Independent Pass 2 Verification Oracles

| Check | Command | Result | Exact Output / Coverage |
| :--- | :--- | :---: | :--- |
| **Node Plugin Tests** | `node --test skills/cf-design-tokens/scripts/*.test.mjs skills/cf-verify-map/scripts/test_run_verify_map.mjs skills/cf-threejs-craft/scripts/threejs.test.mjs skills/cf-geo-seo/scripts/geo-seo.test.mjs` | **PASS** | `74` tests: `70` pass, `0` fail, `4` skipped (opt-in integration), `1080.32ms` |
| **Adapter Integration** | `CF_DESIGNMD_INTEGRATION=1 node --test skills/cf-design-tokens/scripts/designmd.test.mjs` | **PASS** | `36/36` pass (`0` fail, `0` skipped, `3575.76ms` vs `~/.cache/code-factory/designmd/0.4.0`) |
| **Python Hook Suite** | `python3 -m unittest discover -s hooks -p "test_*.py"` | **PASS** | `Ran 129 tests in 14.879s` — `OK` |
| **Ruff Linter** | `ruff check hooks/ sidecars/ workflows/ skills/cf-rewind/ scripts/` | **PASS** | `All checks passed!` (exit `0`) |
| **Workflow Validator** | `python3 workflows/validate_workflows.py --json` | **PASS** | `{"ok": true, "workflows": ["cf-implement-spec", "cf-qa-gate"], "errors": []}` |
| **Skills Lock Verifier** | `python3 hooks/verify_skills_lock.py --json` | **PASS** | `{"checked": 6, "errors": [], "status": "ok"}` (exit `0`) |
| **Docs-Sync Gate** | `python3 scripts/check_docs_sync.py --changed` | **PASS** | `[docs-sync] OK — README.md and .memory/architecture.md match the repo inventory.` |
| **Rules Context Budget** | `wc -c rules/AGENTS.md` | **PASS** | `9802` B (`<= 10,240` B) |
| **Academy Vitest + Coverage** | `cd academy && pnpm run test --coverage` | **PASS** | **`7/7` files, `158/158` passed (`4.57s`)**; `micro-lab-engine.ts` `99.23%`, `InteractiveMicroLab.tsx` `97.91%`, `schemas.ts` `99.6%`, `hitl-evaluator.ts` `86.01%` |
| **Academy Typecheck, Lint & Depcruise** | `cd academy && pnpm run typecheck && pnpm run lint && pnpm exec depcruise src --config .dependency-cruiser.cjs` | **PASS** | `tsc` exit `0`; `next lint`: `✔ No ESLint warnings or errors`; `depcruise`: `0` violations (`51` modules, `139` deps) |
| **Academy Security Audit** | `cd academy && pnpm audit --audit-level=high` | **PASS** | `0` High/Critical (`2` low, `7` moderate dev-only) |
| **Live 3-Viewport Feature Map** | `cd academy && node ../skills/cf-verify-map/scripts/run-verify-map.mjs --map ../.memory/feature-map.md --all-viewports --base-url http://localhost:3117` | **PASS** | **`18/18` passed, `0` failed** across `375x812`, `768x1024`, `1440x900` (`0` console/page/network errors, `0` horizontal overflow) |
| **Pass 2 Remediation Probes** | Live `:3117/api/courses`, `designmd-adapter.mjs diff ... --json`, `generate-tokens.mjs --config ...`, offline `npm audit` (`127.0.0.1:1`), `validate-tokens.mjs`, A2–A5 greps, secret/suppression scan | **PASS** | All `B1`–`B3` fixes verified end-to-end (`B1` exit `0`, `B2` `DESIGNMD_INTEGRITY_MISMATCH`, `B3` live `PreToolUse` gate + `129/129` & `12/12` suites) |

---

## 5. Outer-Loop Answerability Statement

`code-factory` `v3.3.0` integrates `DESIGN.md` design contracts via an integrity-pinned out-of-repo `@google/design.md@0.4.0` adapter (`designmd-adapter.mjs`), deterministic W3C `design/tokens.json` bridging (`design-bridge.mjs`), blended worst-case translucent-surface contrast and prose-literal gates (`generate-tokens.mjs`, `validate-tokens.mjs`), an opt-in `cf-qa-gate` diff gate (`design_md_base_ref`), SHA-256 supply-chain verification (`skills-lock.json` + `verify_skills_lock.py`), attributed vendored references, and Academy Course 10 (`design-contracts` + `glass-contrast-lab`) with Addendum A1–A6 reinforcement. Pass 2 independently confirms that all three Pass 1 blockers (`B1` Course 10 CLI flags and `--json` support, `B2` fail-closed offline/malformed `npm audit` handling, and `B3` `PreToolUse` `force_ask` gating on `setup`/`--update`) plus `N1`/`N2`/`N6` are closed with regression tests and green multi-layer verification (`70/70` + `36/36` Node, `129/129` Python, `158/158` Vitest, `18/18` live 3-viewport `verify:map`, `0` High/Critical CVEs). Rollback remains clean and low-risk via `git revert`, omitting `design_md_base_ref`, or deleting `$CF_DESIGNMD_HOME` (`~/.cache/code-factory/designmd/0.4.0`).

**VERDICT: `SHIP`**
