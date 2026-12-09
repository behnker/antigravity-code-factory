# Feature Spec: Modern Web Guidance Integration — Pinned Gate Adapter, Browser Support Policy, Stage 4 Keep/Drop Triage & Academy Course 14 (`code-factory` v3.7.0)

**Status:** Locked (Approved 2026-12-07 by Ralph). **Execution gated:** implementation starts after `v3.4.0` (`cf-visual-assets`), `v3.5.0` (`frontend-craft`), and `v3.6.0` (`a11y-runtime-gate`) merge (Task 0 rebases onto the `v3.6.0` merge commit).  
**Date:** 2026-12-07  
**Research Input:** [`modern-web-guidance-evaluation.md`](file:///Users/ralphb/.gemini/antigravity/brain/ac2b4d1f-35e8-4b22-99cf-d75008dbcd59/modern-web-guidance-evaluation.md) (evaluation of `GoogleChrome/modern-web-guidance` @ `9eb7c28`, npm `modern-web-guidance@1.0.3` / `1.0.4`)  
**Related ADR:** [`0016-modern-web-guidance-plugin-and-pinned-gate-adapter.md`](../.memory/decisions/0016-modern-web-guidance-plugin-and-pinned-gate-adapter.md) (renumbered from proposed ADR-0011 because ADRs `0011–0015` already landed in `.memory/decisions/`)  
**Baseline:** `code-factory` `v3.6.0` (22 `cf-*` root skills, 14 courses `00–13`, ADRs `0002–0015`).  
**Pre-Approved Platform Prerequisite (2026-12-07):** `antigravity-plugins-official/plugin/modern-web-guidance-plugin` (`1.0.4`) is installed by the user.

---

## 1. Overview, Goals & Explicit Non-Goals

### 1.1 Problem Statement
1. **Unpinned `@latest` network CLI in upstream skill:** The installed `modern-web-guidance` skill instructs agents to execute `npx -y modern-web-guidance@latest ...`, which hits npm unpinned at runtime.
2. **Default-on Clearcut telemetry:** `modern-web.mjs` + `watchdog/main.js` transmits search queries, guide IDs, OS, and calling agent name to `https://play.googleapis.com/log?format=json_proto` (`LOG_SOURCE=2921`) unless `DISABLE_TELEMETRY=1` is set.
3. **No deterministic Stage 4 `legacy-scan` gate:** `cf-qa-review` and `workflows/cf-qa-gate/workflow.py` do not run `legacy-scan --json` or record Keep/Drop triage against `verifierRubric`.
4. **No project Browser Support Policy or Native-First dependency check:** `cf-bootstrap` and `cf-plan` do not capture Baseline browser targets (`Baseline Widely available` vs. `Baseline YYYY`), and `cf-research` has no pre-dependency check to verify whether a native platform primitive replaces a third-party UI library.
5. **No human review curriculum for modern web fluency:** Engineers need structured practice separating legacy agent patterns from modern Baseline primitives and triaging `legacy-scan` findings without gaming the scanner down to zero.

### 1.2 Goals
- **G1 — Pinned Out-of-Repo Adapter (`skills/cf-next-verify/scripts/mwg-adapter.mjs`):** Pin `modern-web-guidance@1.0.4` (`Apache-2.0`, 0 runtime npm dependencies, Node `>= 22`) into `${CF_MWG_HOME:-${XDG_CACHE_HOME:-$HOME/.cache}/code-factory/mwg/1.0.4}` via human-approved `setup` (`force_ask` in `hooks/hitl-gate.py`), verify SHA-512 integrity, enforce `cwd`-confined targets, and force `DISABLE_TELEMETRY=1` on every child invocation.
- **G2 — Stage 4 `legacy-scan` Triage Gate (`cf-qa-review` + `workflows/cf-qa-gate/`):** Add optional `mwg_legacy_scan` (`"off" | "warn" | "strict"`, default `"off"` in `workflow.json` for backward compatibility; `cf-qa-review` passes `"warn"` on frontend/UI reviews) to `cf-qa-gate/workflow.py` and `workflow.json`, emitting normalized `MwgScanReport` JSON with Keep/Drop rubrics into `.memory/qa-report.md` and gracefully skipping when `MWG_NOT_INSTALLED` (exit `2`).
- **G3 — Oracle-Gaming Guard (`cf-eval`):** Add an explicit trigger to `skills/cf-eval/references/eval-rubric.md` blocking commits that delete intentional fallbacks or modify safe code solely to zero out `legacy-scan`.
- **G4 — Browser Support Policy & Native-First Pipeline Updates (`cf-bootstrap`, `cf-plan`, `cf-research`, cross-links):**
  - Add a **Browser Support Policy** block in `cf-bootstrap` project templates (non-destructive, zero bytes added to `rules/AGENTS.md`).
  - Add `Browser Support Policy` + `Native-First Check` table to `plans/templates/feature-spec-template.md` and `skills/cf-bootstrap/resources/feature-spec-template.md` (`cf-plan`).
  - Add a native-first MWG search step to `cf-research` before proposing new frontend UI npm dependencies.
  - Add one-line guide-ID cross-links in `cf-design-tokens`, `cf-threejs-craft`, `cf-geo-seo`, and `cf-verify-map`, plus an experimental WebMCP option note in `cf-website-factory`.
- **G5 — Telemetry Default-Off & Disclosure:** Force `DISABLE_TELEMETRY=1` in `mwg-adapter.mjs` and `scripts/cf-ci-runner.py` child environments, and document `export DISABLE_TELEMETRY=1` in `README.md` and `cf-bootstrap` templates for interactive `npx` calls.
- **G6 — Academy Course 14 (`native-first-web`) + Dogfood Proof:** Ship Course 14 ("Native-First: Modern Web Platform Fluency") with 7 steps, 5 Prompt Vault cards (linking existing `cf-*` root skills so root skill traceability stays 100%), a new deterministic `native-triage-lab` micro-lab, and a real Proof Gallery entry modernizing `academy/src`'s two `[...arr].sort()` findings (`FourDomainShowcase.tsx:69`, `repository.ts:104`) to `.toSorted()`.

### 1.3 Explicit Non-Goals
- Do **not** fork, vendor, or copy the ~210 `modern-web-guidance` markdown guides (`2.5 MB`, `CC-BY-4.0`) into `code-factory/skills/`.
- Do **not** add a new top-level `cf-*` skill (root skill count stays unchanged from `v3.6.0`).
- Do **not** bundle `chrome-extensions` into core Code Factory workflows (it stays opt-in per extension project via the installed plugin).
- Do **not** add bytes to `rules/AGENTS.md` (`+0 B`, keeping it `<= 10,240 B` and avoiding conflicts with `v3.6.0` §5.2).
- Do **not** add npm or PyPI dependencies to the `code-factory` plugin root or `academy/package.json`.
- Do **not** make `mwg_legacy_scan: "strict"` the default (scanner covers ~20% of the catalog and requires Keep/Drop human/verifier triage).

### 1.4 Success Criteria (Machine Oracles)
| # | Oracle | Pass condition |
|---|---|---|
| S1 | `node --test skills/cf-next-verify/scripts/*.test.mjs` | All pass, including `mwg-adapter.test.mjs` (missing cache exit `2` `MWG_NOT_INSTALLED`, integrity tamper exit `2` `MWG_INTEGRITY_MISMATCH`, path traversal exit `2` `PATH_OUTSIDE_WORKSPACE`, `DISABLE_TELEMETRY=1` env verification, mock/pinned `legacy-scan --json` normalization, `warn` vs `strict` exit codes) |
| S2 | `CF_MWG_INTEGRATION=1 node skills/cf-next-verify/scripts/mwg-adapter.mjs legacy-scan --target academy/src --json` | Exit `0`, valid `MwgScanReport` JSON, zero outbound telemetry (`DISABLE_TELEMETRY=1` verified), `totalFindings === 0` after Academy dogfood fix |
| S3 | `python3 -m unittest discover -s hooks -p "test_*.py"` | All pass, including `hitl-gate.py` `force_ask` match for `mwg-adapter.mjs setup`, `cf-qa-gate` `mwg_legacy_scan` arg validation & propagation tests, and `test_docs_sync.py` |
| S4 | `python3 workflows/validate_workflows.py --json` | `2/2` valid, including `mwg_legacy_scan` schema in `workflows/cf-qa-gate/workflow.json` |
| S5 | `ruff check hooks/ sidecars/ workflows/ scripts/` | `0` warnings/errors |
| S6 | `python3 scripts/check_docs_sync.py --changed` | `[docs-sync] OK` |
| S7 | `wc -c rules/AGENTS.md` | `<= 10,240 B` (`+0 B` over `v3.6.0` baseline) |
| S8 | `cd academy && pnpm run sync:resources && bash ../skills/cf-next-verify/scripts/verify-stack.sh . --coverage && pnpm audit --audit-level=high` | `0` High/Critical CVEs, `micro-lab-engine.ts` line coverage `>= 95%`, 100% root-skill traceability, `0` `depcruise` violations |
| S9 | `cd academy && pnpm run verify:map` | `100%` pass at `375px`, `768px`, `1440px` across all `15` courses (`00–14`), including Course 14 `[data-testid="native-triage-lab"]` |

---

## 2. System Architecture

### 2.1 Component Diagram
```mermaid
flowchart LR
  PLG["modern-web-guidance-plugin (installed v1.0.4, guidance/search UX)"] -.->|"agent queries"| DEV["cf-frontend / Human"]
  PIN["skills/cf-next-verify/resources/mwg/{package.json,package-lock.json}"] -->|"human-approved setup (force_ask)"| CACHE["User Cache ~/.cache/code-factory/mwg/1.0.4"]
  AD["skills/cf-next-verify/scripts/mwg-adapter.mjs (DISABLE_TELEMETRY=1)"] -->|"execFile local bin (zero network)"| CACHE
  AD -->|"MwgScanReport JSON"| QG["workflows/cf-qa-gate/workflow.py (mwg_legacy_scan: off|warn|strict)"]
  QG -->|"Keep/Drop findings"| QA[".memory/qa-report.md + cf-reviewer"]
  BS["cf-bootstrap + cf-plan templates"] -->|"Browser Support Policy + Native-First Check"| SPEC["Project AGENTS.md & plans/*-spec.md"]
  ACAD["Academy Course 14 (native-first-web + native-triage-lab)"] -.->|"teaches human triage"| DEV
```

### 2.2 Sequence: Stage 4 `legacy-scan` Triage Gate
```mermaid
sequenceDiagram
  participant QG as cf-qa-gate / cf-qa-review
  participant AD as mwg-adapter.mjs (DISABLE_TELEMETRY=1)
  participant MWG as Cached modern-web-guidance@1.0.4
  participant REV as cf-reviewer (clean context)
  QG->>AD: legacy-scan --target <target_dir> --mode warn --json
  alt Cache missing (exit 2)
    AD-->>QG: { code: "MWG_NOT_INSTALLED" }
    QG-->>REV: Non-blocking skip note in qa-report.md
  else Cache verified (SHA-512 match)
    AD->>MWG: execFile modern-web.mjs legacy-scan <target> --json (DISABLE_TELEMETRY=1)
    MWG-->>AD: Raw findings + verifierRubric (keepWhen / dropWhen)
    AD-->>QG: Normalized MwgScanReport JSON
    QG-->>REV: Findings listed as WARN (or FAIL if strict) for Keep/Drop triage
  end
```

---

## 3. Contracts & Validation Schemas

All Node scripts use Node built-ins only (`>= 22` enforced cleanly when invoking MWG; `--help` and path/arg validation work on Node `>= 18`), plain-JS runtime validation, `--json` output, and exit codes **0 PASS / 1 FAIL / 2 CONFIG_ERROR**. Errors emit `{ "code": "...", "message": "..." }` to `stderr`.

### 3.1 `skills/cf-next-verify/scripts/mwg-adapter.mjs`
```
node skills/cf-next-verify/scripts/mwg-adapter.mjs setup
node skills/cf-next-verify/scripts/mwg-adapter.mjs search      --query "<2-5 words>" [--json]
node skills/cf-next-verify/scripts/mwg-adapter.mjs retrieve    --ids "<id1,id2>" [--json]
node skills/cf-next-verify/scripts/mwg-adapter.mjs legacy-scan --target <rel-path> [--mode warn|strict] [--json]
```
- **Pinned cache root:** `${CF_MWG_HOME:-${XDG_CACHE_HOME:-$HOME/.cache}/code-factory/mwg/1.0.4}`.
- **Pinned package (`skills/cf-next-verify/resources/mwg/package.json` + committed `package-lock.json`):**
  - Package: `"modern-web-guidance": "1.0.4"` (`Apache-2.0` code / `CC-BY-4.0` guides, `0` runtime dependencies).
  - Integrity constant: `"sha512-OudeK9K1TMmHc9v7eEwX7oULGeEzwQXry2JKNeLdqcLuWrqHCx5zyt+vTFX35PPBXsN4ym/45JQ+HWgdFiWSPA=="`.
- **`setup` rules:**
  - Copies `package.json` and `package-lock.json` into `<home>` and runs `npm ci --prefix <home> --ignore-scripts --no-audit --no-fund` (`execFile`, no shell, `180_000 ms` timeout).
  - Verifies `<home>/package-lock.json` integrity + version match AND confirms `0` third-party dependencies in `lock.packages`.
  - Registered in `hooks/hitl-gate.py` as `force_ask` (`"code-factory mwg setup"` regex matching `(?:\S*/)?mwg-adapter\.mjs\s+setup(?:\s|$)`).
- **Runtime security & containment rules:**
  - Every `execFile` call into the cached CLI passes `env: { ...process.env, DISABLE_TELEMETRY: "1" }`, stripping any `DEBUG_MWG_TELEMETRY` unless explicitly requested, and enforces a `30_000 ms` timeout and `4 MiB` stdout cap.
  - `--target` resolves via `fs.realpathSync` and **must** stay inside `fs.realpathSync(process.cwd())` (exit `2` `PATH_OUTSIDE_WORKSPACE` otherwise).
  - `--query` must be `2..120` chars, non-empty, no null bytes. `--ids` matches `^[a-z0-9-]+(,[a-z0-9-]+){0,9}$`.
  - Requires `Number(process.versions.node.split('.')[0]) >= 22` before invoking the cached binary (otherwise exit `2` `MWG_NODE_VERSION_TOO_OLD`).
  - `legacy-scan` in `--mode warn` (default) exits `0` even when `totalFindings > 0` (sets `status: "WARN"` in JSON); in `--mode strict`, exits `1` when `totalFindings > 0` (`status: "FAIL"`).

```ts
type MwgFinding = {
  file: string;
  line: number;
  message: string;
  lineContent: string;
};

type MwgRuleResult = {
  guideId: string;
  ruleId: string;
  summary: string;
  verifierRubric: {
    keepWhen: string[];
    dropWhen: string[];
  };
  findings: MwgFinding[];
};

type MwgScanReport = {
  adapterVersion: "1.0.4";
  telemetryDisabled: true;
  mode: "warn" | "strict";
  status: "PASS" | "WARN" | "FAIL";
  target: string;
  scannedFileCount: number;
  activeGuideCount: number;
  activeRuleCount: number;
  totalFindings: number;
  rules: MwgRuleResult[];
};
```
**Error codes:** `MWG_NOT_INSTALLED`, `MWG_INTEGRITY_MISMATCH`, `MWG_NODE_VERSION_TOO_OLD`, `MWG_TIMEOUT`, `PATH_OUTSIDE_WORKSPACE`, `INVALID_ARGS`, `MWG_EXEC_ERROR`.

### 3.2 `workflows/cf-qa-gate/{workflow.json,workflow.py}` Extension
- Add optional argument `mwg_legacy_scan`: `"off" | "warn" | "strict"` (default `"off"` in `workflow.json` matching `run_a11y_gate` opt-in parity; `cf-qa-review` sets `"warn"` on frontend reviews).
- `validate_qa_args` rejects any value outside `{"off", "warn", "strict"}` (fail-closed).
- When `mwg_legacy_scan != "off"`, `workflow.py` runs `node <repo>/skills/cf-next-verify/scripts/mwg-adapter.mjs legacy-scan --target <target_dir> --mode <mode> --json` (`shell=False`, `30s` timeout, `DISABLE_TELEMETRY=1`):
  - Exit `2` (`MWG_NOT_INSTALLED` or `MWG_NODE_VERSION_TOO_OLD`) → non-blocking skip note `"mwg legacy-scan skipped: adapter not installed"` (matching `DESIGN_GATE_NOT_INSTALLED_NOTE` pattern).
  - `--mode warn` with findings → recorded in QA gate findings as `severity: "warning"` with `ruleId`, `file:line`, and `verifierRubric` summary for `cf-reviewer` Keep/Drop audit.
  - `--mode strict` with findings (exit `1`) → `BLOCK`.

### 3.3 `cf-bootstrap`, `cf-plan`, `cf-research`, `cf-eval` & Cross-Links
- **`skills/cf-bootstrap/`:** Add `resources/browser-support-policy.md` (a compact `.agents/rules/browser-support.md` template, created non-destructively via `copy_if_missing` only when `package.json` is present) defining:
  - Target Baseline (`Baseline Widely available` by default, or explicit `Baseline YYYY` / browser matrix).
  - Fallback rule (custom fallbacks `<= 20` lines with no external polyfill deps unless explicitly approved).
  - Telemetry opt-out reminder (`export DISABLE_TELEMETRY=1` for interactive `modern-web-guidance` CLI use).
- **`cf-plan` (`plans/templates/feature-spec-template.md` + `skills/cf-bootstrap/resources/feature-spec-template.md`):** Extend §5 UI/UX & Accessibility Specs with:
  - **Browser Support Policy:** reference `.agents/rules/browser-support.md` or state Baseline target.
  - **Native-First Check:** list any interactive UI primitive (`dialog`, `popover`, `anchor`, `select`, `:user-invalid`, `view-transition`, `scroll-timeline`) checked via `modern-web-guidance` before adding JS/CSS packages.
- **`cf-research` (`skills/cf-research/SKILL.md`):** Add one bullet in Step 2 requiring a `modern-web-guidance` search before approving any new frontend UI/date/DOM helper dependency.
- **`cf-eval` (`skills/cf-eval/references/eval-rubric.md`):** Add `MWG Legacy-Scan Anti-Gaming` check under Trajectory (`Oracle Honesty` / `Assertion-Tamper`): fail if a diff deletes intentional browser fallbacks or modifies safe non-Array/pre-ES2023 code solely to drive `legacy-scan` to `0`.
- **Cross-links (`1–3` lines each in existing `references/`):**
  - `skills/cf-design-tokens/references/vibe-design-and-ux-rules.md`: cite `design-token-reactivity`, `color`, `dark-mode` (reaffirming 3-layer `tokens.json` + composite contrast as normative).
  - `skills/cf-threejs-craft/references/utsubo-100-threejs-guide.md`: cite `expose-canvas-content-to-browser-features`, `interactive-content-in-3d-scenes`.
  - `skills/cf-geo-seo/references/geo-aeo-seo-playbook.md`: cite `webmcp`, `agentic-forms`.
  - `skills/cf-website-factory/SKILL.md`: note optional experimental WebMCP stage (`webmcp`, `agentic-javascript-tools`, Chromium `146+`, guarded against high-risk destructive actions).
  - `skills/cf-qa-review/SKILL.md`: document Step 1 `mwg-adapter.mjs legacy-scan` + Keep/Drop triage in `.memory/qa-report.md`.

### 3.4 Academy Course 14 (`native-first-web`) & `native-triage-lab` Schema
- **Course metadata (`academy/content/courses/native-first-web/course.json`):**
  - `id: "native-first-web"`, `slug: "native-first-web"`, `number: 14`, `title: "Native-First: Modern Web Platform Fluency"`.
  - **7 steps** covering: (1) Why agents write legacy code & eval-pruned guidance, (2) Baseline targets & Browser Support Policy authoring, (3) Native HTML/CSS primitive swaps (`<dialog closedby>`, Popover, Anchor Positioning, `:user-invalid`, `commandfor`, View Transitions, Container Queries), (4) Performance you can feel (`INP`, `scheduler.yield`, `content-visibility`, fetch priority), (5) Secure-by-platform (Passkeys, Trusted Types, HTML Sanitizer, origin checks), (6) Triage like a reviewer (`legacy-scan` Keep/Drop without scanner-gaming — using real `academy/src` `toSorted()` findings), (7) Experimental agent-ready UI (`WebMCP` tool naming, schemas, `AbortSignal`, and destructive-action guardrails).
  - **5 Prompt Vault cards** linked via `skillRef` to existing root skills (`cf-research`, `cf-plan`, `cf-bootstrap`, `cf-qa-review`, `cf-website-factory`) — keeps **100% root-skill traceability** and **0** new root skills.
  - **Attribution rule:** Link out to `https://developer.chrome.com/docs/modern-web-guidance` and `https://googlechrome.github.io/modern-web-guidance-src/` rather than mirroring upstream prose; include `CC-BY-4.0` attribution in `NOTICE` / Course 14 notes if any short rubric or wording excerpt is quoted.
- **New Micro-Lab Schema (`NativeTriageLabSchema` in `academy/src/lib/schemas.ts`):**
```ts
export const NativeTriageCaseSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/),
  file: z.string().min(1).max(160),
  line: z.number().int().min(1),
  ruleId: z.string().min(1).max(80),
  snippet: z.string().min(1).max(280),
  rubricHint: z.string().min(1).max(240),
  expectedVerdict: z.enum(["keep", "drop"]),
  rationale: z.string().min(1).max(320),
});

export const BaselinePolicyScenarioSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/),
  feature: z.string().min(1).max(120),
  baselineStatus: z.enum(["widely-available", "newly-available", "limited"]),
  fallbackLines: z.number().int().min(0).max(200),
  requiresExternalPolyfill: z.boolean(),
});

export const NativeTriageLabSchema = MicroLabBaseSchema.extend({
  kind: z.literal("native-triage-lab"),
  cases: z.array(NativeTriageCaseSchema).min(4).max(8),
  policyScenarios: z.array(BaselinePolicyScenarioSchema).min(2).max(5),
});
```
- **Pure Engine (`academy/src/lib/micro-lab-engine.ts`):**
  - `evaluateNativeTriageLab(cases, selections, policyConfig, policyScenarios)`:
    - Computes Keep/Drop classification accuracy (`correctCount / cases.length`, pass requires `100%` classification).
    - Evaluates each `BaselinePolicyScenario` deterministically against `{ target: "widely-available" | "newly-available", maxFallbackLines: number, allowPolyfills: boolean }` → `"ship-native" | "ship-with-fallback" | "reject-or-redesign"`.
- **Proof Gallery + Dogfooding (`academy/`):**
  - Modernize `academy/src/components/FourDomainShowcase.tsx:69` and `academy/src/lib/repository.ts:104` from `[...arr].sort(...)` to `.toSorted(...)`.
  - Capture real `mwg-adapter.mjs legacy-scan --target academy/src --json` before (`2` findings) and after (`0` findings) artifacts into Course 14's `proofGallery` (`ProofMetricSchema` + `ProofArtifactSchema`) and `.memory/feature-map.md`.

---

## 4. Atomic Task Breakdown (Non-Overlapping File Partitions)

- [ ] **Task 0 (Rebase & Shared Contracts):** Rebase onto `v3.6.0` merge commit; confirm `modern-web-guidance@1.0.4` tarball SHA-512 & zero dependencies; commit `skills/cf-next-verify/resources/mwg/{package.json,package-lock.json}` and root `NOTICE` `Apache-2.0` / `CC-BY-4.0` attribution.
- [ ] **Task 1 (Pinned Adapter & HITL Hook — Backend/Tooling):** Implement `skills/cf-next-verify/scripts/mwg-adapter.mjs` + `skills/cf-next-verify/scripts/mwg-adapter.test.mjs`; register `mwg-adapter.mjs setup` (`force_ask`) in `hooks/hitl-gate.py` + `hooks/test_hitl_gate.py`; set `DISABLE_TELEMETRY=1` in `scripts/cf-ci-runner.py` child env.
- [ ] **Task 2 (QA Workflow & Skill Guidance):** Update `workflows/cf-qa-gate/{workflow.json,workflow.py}`, `hooks/test_phase2_sidecar_workflows.py`, `skills/cf-bootstrap/{SKILL.md,scripts/bootstrap.sh,resources/browser-support-policy.md,resources/feature-spec-template.md}`, `plans/templates/feature-spec-template.md`, `skills/cf-research/SKILL.md`, `skills/cf-qa-review/SKILL.md`, `skills/cf-eval/references/eval-rubric.md`, and 1-line cross-links in `cf-design-tokens`, `cf-threejs-craft`, `cf-geo-seo`, `cf-website-factory`.
- [ ] **Task 3 (Academy Schema, Engine & UI):** Add `NativeTriageLabSchema` to `academy/src/lib/schemas.ts`, `evaluateNativeTriageLab` to `academy/src/lib/micro-lab-engine.ts`, renderer branch (`data-testid="native-triage-lab"`) in `academy/src/components/InteractiveMicroLab.tsx`, Course 14 emblem in `CourseEmblem.tsx`, and `.toSorted()` modernization in `FourDomainShowcase.tsx` & `repository.ts`.
- [ ] **Task 4 (Course 14 Content, Media & Proof Pack):** Author `academy/content/courses/native-first-web/course.json` (7 steps, 5 prompts, `native-triage-lab`, real before/after `legacy-scan` Proof Gallery), optional Remotion explainer MP4, update `.memory/feature-map.md`, and run `pnpm run sync:resources`.
- [ ] **Task 5 (Tests & Docs Sync):** Add unit/component tests in `academy/tests/native-first-web.test.tsx` + update course count assertions in `schemas-and-prompts.test.ts`; update `README.md` (telemetry disclosure + `v3.7.0`), `plugin.json` (`3.7.0`), and run `python3 scripts/check_docs_sync.py --write`.
- [ ] **Task 6 (Decoupled Stage 4 Verification):** Execute full test matrix (S1–S9) and decoupled `cf-reviewer` + `cf-eval` audit in a clean context, writing `.memory/qa-report.md` (`SHIP` verdict required).

---

## 5. Senior Engineer Sign-Off
- [x] Spec is self-contained with zero implicit assumptions.
- [x] CLI adapter, workflow schema, and micro-lab Zod contracts include validation rules and error codes.
- [x] Task checklist is decomposed into atomic, non-overlapping file partitions.
- [x] Locked & approved by Ralph (`proceed`, 2026-12-07); execution gated on `v3.4.0`–`v3.6.0` completion.
