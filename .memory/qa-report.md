# Stage 4 Dual-Axis Evaluation (`cf-eval`) — `code-factory` `v3.5.0` (Frontend Craft & Course 12 `design-taste`)

**Date:** 2026-12-08  
**Spec:** [`plans/frontend-craft-spec.md`](file:///Users/ralphb/Projects_Personal/Project_Antigravity/plans/frontend-craft-spec.md) (§1–§10, Addenda A1–A4, B1–B5, §10.3)  
**ADR:** [`0012-reconciled-frontend-craft-rules-and-vendored-upstream.md`](file:///Users/ralphb/Projects_Personal/Project_Antigravity/.memory/decisions/0012-reconciled-frontend-craft-rules-and-vendored-upstream.md)  
**Rubric:** [`skills/cf-eval/references/eval-rubric.md`](file:///Users/ralphb/Projects_Personal/Project_Antigravity/skills/cf-eval/references/eval-rubric.md) · [`tdd-red-green-evidence.md`](file:///Users/ralphb/Projects_Personal/Project_Antigravity/skills/cf-eval/references/tdd-red-green-evidence.md)  
**Baseline Reviewed:** Uncommitted branch `feat/v3.5.0-frontend-craft` vs `main` (`f602c40`), **Pass 2 re-review** in a clean, decoupled `pro` reviewer context (`cf-reviewer`). Only `.memory/qa-report.md` was written by the reviewer.  
**Verdict:** **`SHIP`** *(Pass 1 **`BLOCK`** findings `B1`, `B2`, and non-blocking `N4` are verified resolved with regression tests; `0` blocking defects remain across security, supply chain, craft oracles S1–S13, rendered dogfood, S12 blind A/B, and execution trajectory.)*

---

## Executive Dual-Axis Scorecard (Pass 2)

| Axis | Dimension | Status | Evidence Summary |
| :--- | :--- | :---: | :--- |
| **Axis 1** | **Security, Supply Chain & Dependencies** | **PASS** | `0` new npm/PyPI dependencies (`package.json`, `academy/package.json`, `academy/pnpm-lock.yaml`, `academy/pnpm-workspace.yaml` have `0` diffs vs `f602c40`); `pnpm audit --audit-level=high` reports `0` High/Critical CVEs (`2` low, `7` moderate). Vendored [`gemini-frontend-design.md`](file:///Users/ralphb/Projects_Personal/Project_Antigravity/skills/cf-design-tokens/references/upstream/gemini-frontend-design.md) body hashes to `ddb259be8994bd83beaac0c70eaa0d199175c4b54e4200bed5b82c0ec1614e23`, [`LICENSE-demolab`](file:///Users/ralphb/Projects_Personal/Project_Antigravity/skills/cf-design-tokens/references/upstream/LICENSE-demolab) hashes to `c95bae1d1ce0235ecccd3560b772ec1efb97f348a79f0fbe0a634f0c2ccefe2c`, `ui-brief.md` lock hash updated to `cf20f356f22522557000ad7a6ca4dd6044f503fa334af42bb43af8badf755ca3`, and `python3 hooks/verify_skills_lock.py --json` passes `10/10`. All new CLIs enforce `realpathSync` workspace confinement, NUL-byte rejection (`N4` fixed at [`audit-frontend-craft.mjs:212-214`](file:///Users/ralphb/Projects_Personal/Project_Antigravity/skills/cf-design-tokens/scripts/audit-frontend-craft.mjs#L212-L214)), prototype-pollution guards (`__proto__`/`constructor`/`prototype`), size/file caps, linear ReDoS-safe regexes, and token-only excerpts. |
| **Axis 1** | **Frontend Craft Gates & Oracles (S1–S11, S13)** | **PASS** | `B1` fixed at [`audit-frontend-craft.mjs:688-701`](file:///Users/ralphb/Projects_Personal/Project_Antigravity/skills/cf-design-tokens/scripts/audit-frontend-craft.mjs#L688-L701) + regression test [`audit-frontend-craft.test.mjs:530-561`](file:///Users/ralphb/Projects_Personal/Project_Antigravity/skills/cf-design-tokens/scripts/audit-frontend-craft.test.mjs#L530-L561); `B2` fixed in [`ui-brief.md:81-99`](file:///Users/ralphb/Projects_Personal/Project_Antigravity/skills/cf-website-factory/references/ui-brief.md#L81-L99) + regression test [`lint-ui-brief.test.mjs:271-284`](file:///Users/ralphb/Projects_Personal/Project_Antigravity/skills/cf-design-tokens/scripts/lint-ui-brief.test.mjs#L271-L284). Full Pass 2 re-verification green: `73` (`69` pass, `0` fail, `4` opt-in skipped) in `cf-design-tokens`; `138` (`134` pass, `4` skipped) across all plugin Node suites; `138/138` Python; `0` Ruff; `2/2` workflows; `193/193` Academy Vitest; `18/18` `verify:map`; `rules/AGENTS.md` `10,060 B <= 10,240 B`; `[docs-sync] OK`; S9 `ZERO_MATCHES`. |
| **Axis 1** | **Rendered Dogfood Critique (`clean-site`) & S12 Blind A/B** | **PASS** | Host Playwright + visual screenshot verification of `clean-site` (`1440x900` opening + `1x`/`2x`/`3x` scroll, `390x844` opening + `1x` scroll) passes **11/11**. Clean-context S12 blind A/B preference evaluation (`4` briefs, randomized A/B blinding in `.tmp/s12/key.json`) preferred **`v3.5.0` in `4/4` briefs (`100%`)** with High confidence. |
| **Axis 2** | **Execution Trajectory, Partition, A4 & D7 Compliance** | **PASS** | Disjoint §8/§10 ownership respected; zero unapproved dependency changes; zero `@ts-ignore` / `.skip()` tampering; all edited test assertions (`tokens.test.mjs:22`, `designmd.test.mjs:66-67`, `academy/tests/*` §10.3 `12->13`, `style-from-tokens.test.mjs:124-125`) are explicitly authorized by spec or human sign-off. Zero hand-edits in `academy/src/**` (only auto-generated [`generated-plugin-version.ts:2`](file:///Users/ralphb/Projects_Personal/Project_Antigravity/academy/src/data/generated-plugin-version.ts#L2) via `sync:resources`). |

---

## 1. Axis 1 — Output Quality, Security, Supply Chain & Oracles (S1–S11, S13)

### 1.1 Independent Pass 2 Verification Runbook (Observed Results)

| Oracle | Command Run Independently | Result | Observed Output |
| :--- | :--- | :---: | :--- |
| **S1** | `node --test skills/cf-design-tokens/scripts/*.test.mjs` | **PASS** | `73` tests: `69` pass, `0` fail, `4` skipped (`CF_DESIGNMD_INTEGRATION=1` opt-in), including `B1` (`audit-frontend-craft.test.mjs:530-561`) & `B2` (`lint-ui-brief.test.mjs:271-284`) regressions. |
| **All Plugin Node** | `node --test skills/cf-*/scripts/*.test.mjs` | **PASS** | `138` tests: `134` pass, `0` fail, `4` skipped (`CF_DESIGNMD_INTEGRATION=1`). |
| **S2** | `node skills/cf-design-tokens/scripts/generate-tokens.mjs --config skills/cf-design-tokens/resources/tokens.template.json` | **PASS** *(see `N2`)* | Exits `0`; emits all 9 `WARN [PLACEHOLDER_TOKEN]` lines on stderr; CSS contains `--font-display`, `--font-body`, `--text-hero`, `--text-heading`, `--text-body`, `--text-sm` in both `:root` and `@theme inline`. *(Note `N2`: passing `--out /tmp/t.css` from repo root exits `2` `PATH_OUTSIDE_WORKSPACE` due to cwd confinement; workspace-relative `--out` passes in `craft.test.mjs:129-148`.)* |
| **S3** | `node skills/cf-design-tokens/scripts/generate-tokens.mjs --config skills/cf-design-tokens/resources/tokens.template.json --strict` | **PASS** | Exits `1`; first stderr line `FAIL PLACEHOLDER_TOKENS_UNRESOLVED (9)`. |
| **S4** | `node skills/cf-design-tokens/scripts/generate-tokens.mjs --config skills/cf-design-tokens/scripts/fixtures/craft/three-fonts.tokens.json --strict` | **PASS** | Exits `1`; `FAIL CRAFT_WARNINGS (1)` / `WARN [TYPO_FONT_FAMILY_LIMIT]`; `craft.test.mjs:177-230` confirms `cf.allowMono: true` passes 3 fonts and fails 4. |
| **S5** | `node skills/cf-design-tokens/scripts/generate-tokens.mjs --config skills/cf-design-tokens/scripts/fixtures/craft/five-steps.tokens.json --strict` | **PASS** | Exits `1`; `FAIL CRAFT_WARNINGS (1)` / `WARN [TYPO_BODY_SCALE_LIMIT]`; `craft.test.mjs:232-289` confirms `cf.dense: true` allows 4 body steps (excluding exempt `hero`/`wordmark`), never 5. |
| **S6** | `node skills/cf-design-tokens/scripts/audit-frontend-craft.mjs --dir skills/cf-design-tokens/scripts/fixtures/craft/slop-site --json` | **PASS** | Exits `1`; `errors: 2, warnings: 8`; findings match [`slop-site.expected.json`](file:///Users/ralphb/Projects_Personal/Project_Antigravity/skills/cf-design-tokens/scripts/fixtures/craft/slop-site.expected.json) (`10/10` exact `{file, line, id}`). |
| **S7** | `node skills/cf-design-tokens/scripts/audit-frontend-craft.mjs --dir skills/cf-design-tokens/scripts/fixtures/craft/clean-site --strict --json` | **PASS** | Exits `0`; `{"status": "PASS", "errors": 0, "warnings": 0, "findings": []}`. Also `validate-tokens.mjs --dir .../clean-site --json` passes (`1` file, `0` violations). |
| **S8** | `python3 hooks/verify_skills_lock.py --json` + raw SHA-256 verification | **PASS** | `{"checked": 10, "errors": [], "status": "ok"}`. Body below 2-line header + blank line in `gemini-frontend-design.md` = `ddb259be8994bd83beaac0c70eaa0d199175c4b54e4200bed5b82c0ec1614e23` (matches `.tmp/upstream/demolab/SKILL.md`); full file = `52c2a0fbcb351ab790c31dc588d7015bbe085aa7abba471b7a614fc3ee2e572f`; `LICENSE-demolab` = `c95bae1d1ce0235ecccd3560b772ec1efb97f348a79f0fbe0a634f0c2ccefe2c`; `ui-brief` = `cf20f356f22522557000ad7a6ca4dd6044f503fa334af42bb43af8badf755ca3`. |
| **S9** | `rg -n -i "50% hero\|border-beam\|stats strip\|JetBrains Mono" skills/` | **PASS** | `ZERO_MATCHES` across all of `skills/`. |
| **S10** | `cd academy && pnpm run typecheck && pnpm run lint && pnpm run arch:check && pnpm audit --audit-level=high && pnpm run test` | **PASS** | `tsc` clean; `next lint` `0` warnings/errors; `depcruise` `0` violations (`52` modules, `140` deps); `pnpm audit --audit-level=high` `0` High/Critical (`2` low, `7` moderate); Vitest `9/9` files / `193/193` tests passed (incl. `design-taste.test.tsx` `9/9` and `22/22` skill traceability across `13` courses `[0..12]`). *(Coordinator Pass 2 log also verified `sync:resources` + `verify-stack.sh --coverage` `6/6` + `next build` `7/7` pages.)* |
| **S11** | `cd academy && pnpm run verify:map --base-url http://127.0.0.1:3128` + Playwright Course 12 check | **PASS** | `18/18` checks passed across `mobile (375x812)`, `tablet (768x1024)`, and `desktop (1440x900)`, `0` console/page/network errors, `0px` horizontal overflow; live Playwright verified `13` course cards and clicking `course-card-design-taste` renders `[data-testid="interactive-micro-lab"]` (`Spot the AI Slop...`). |
| **S13** | `wc -c rules/AGENTS.md` & `python3 scripts/check_docs_sync.py --changed` | **PASS** | `10060 rules/AGENTS.md` (`<= 10,240 B`); `[docs-sync] OK — README.md and .memory/architecture.md match the repo inventory.` |
| **Python / Ruff / Workflows** | `python3 -m unittest discover -s hooks -p "test_*.py"`, `ruff check`, `validate_workflows.py --json` | **PASS** | `138/138` tests OK (`15.244s`); Ruff `All checks passed!`; `2/2` workflows valid (`"ok": true`, `"errors": []`). |
| **Addenda Greps (A3, B1–B4)** | `rg` checks across `vibe-brief-template.md`, `ui-brief.md`, `cf-grill-me/SKILL.md`, `cf-implement/SKILL.md`, `cf-triage/SKILL.md`, `ui-vocabulary.md` | **PASS** | A3 (`Density|Layout Variance|Motion Intensity`): lines `16–18`; B1 (`Loading|375|data-testid|tokens.json`): `>= 12` hits; B2 (`ui-brief`): line `21`; B3 (`Targeted edit`): `2` hits (`cf-implement:21`, `cf-triage:22`); B4: `0` raw `#hex` or `px` literals in `ui-vocabulary.md`. |

### 1.2 Security, Boundary & Remediation Verification

- **Hardcoded Secrets & Excerpt Leakage:** `0` hardcoded credentials across diff. [`audit-frontend-craft.mjs:237-241,877-889`](file:///Users/ralphb/Projects_Personal/Project_Antigravity/skills/cf-design-tokens/scripts/audit-frontend-craft.mjs#L237-L241) emits only the matched rule token (`<= 120` chars), verified by [`audit-frontend-craft.test.mjs:251-266`](file:///Users/ralphb/Projects_Personal/Project_Antigravity/skills/cf-design-tokens/scripts/audit-frontend-craft.test.mjs#L251-L266).
- **Path Confinement & Resource Bounds:**
  - [`generate-tokens.mjs:521-561,833-855`](file:///Users/ralphb/Projects_Personal/Project_Antigravity/skills/cf-design-tokens/scripts/generate-tokens.mjs#L521-L561) confines both `--config` and `--out` to `fs.realpathSync(cwd)`, enforces `MAX_CONFIG_BYTES = 1 MB`, and blocks `__proto__`/`constructor`/`prototype` (`FORBIDDEN_KEYS`).
  - [`audit-frontend-craft.mjs:208-235,1050-1081`](file:///Users/ralphb/Projects_Personal/Project_Antigravity/skills/cf-design-tokens/scripts/audit-frontend-craft.mjs#L208-L235) explicitly rejects `\0` NUL bytes (`N4` fixed), confines `--dir` via `realpathSync`, skips symlinks (`Dirent.isFile()`/`isDirectory()` return `false` for symlinks), skips files `> 1 MB`, enforces `MAX_SCAN_FILES = 10_000` (`SCAN_LIMIT`, exit `2`), and finishes `950 KB` adversarial single-line TSX in `~37 ms`.
  - [`lint-ui-brief.mjs:104-131,171-208`](file:///Users/ralphb/Projects_Personal/Project_Antigravity/skills/cf-design-tokens/scripts/lint-ui-brief.mjs#L104-L131) confines `--file` (`MAX_BRIEF_BYTES = 256 KB`) and `--tokens` (`MAX_TOKENS_BYTES = 1 MB`), guards `FORBIDDEN_KEYS`, and returns exit `0`/`1`/`2`.
- **Pass 1 Blocking Defects Resolved (`B1` & `B2`):**
  - **`B1` Closed:** [`audit-frontend-craft.mjs:688-701`](file:///Users/ralphb/Projects_Personal/Project_Antigravity/skills/cf-design-tokens/scripts/audit-frontend-craft.mjs#L688-L701) removed `code === 59` from mid-URL termination and trims trailing semicolons (`urlSlice.replace(/;+$/, "")`). Verified independently with 3-family multi-weight Google Fonts CSS2 `<link>` (`CRAFT_FONT_FAMILY_LIMIT: JetBrains Mono (3/2)`) and [`audit-frontend-craft.test.mjs:530-561`](file:///Users/ralphb/Projects_Personal/Project_Antigravity/skills/cf-design-tokens/scripts/audit-frontend-craft.test.mjs#L530-L561).
  - **`B2` Closed:** [`ui-brief.md:81-99`](file:///Users/ralphb/Projects_Personal/Project_Antigravity/skills/cf-website-factory/references/ui-brief.md#L81-L99) now includes `## Platform`, `## Page Structure`, separate `- States:`, `- Accessibility:`, `- Viewports:`, `- Selectors:`, and verbatim `## Scope Clause`, verified by [`lint-ui-brief.test.mjs:271-284`](file:///Users/ralphb/Projects_Personal/Project_Antigravity/skills/cf-design-tokens/scripts/lint-ui-brief.test.mjs#L271-L284) (`0` violations for both `§3 create` and `§4 edit`) and `verify_skills_lock.py --json` (`10/10` OK).

---

## 2. Axis 2 — Execution Trajectory, Spec Adherence, Anti-Gaming & D7 Audit

- **Spec & Partition Adherence (§8, §10):**
  - **Task 0:** ADR-0012, verbatim upstream `gemini-frontend-design.md` + `LICENSE-demolab`, and `fixtures/craft/**` + regenerated `designmd.test.mjs` golden.
  - **P1:** `generate-tokens.mjs`, `craft.test.mjs`, `tokens.template.json`, `tokens.test.mjs` (line `22` only), `lint-ui-brief.mjs`, `lint-ui-brief.test.mjs` (plus Pass 2 `B2` regression).
  - **P2:** `audit-frontend-craft.mjs`, `audit-frontend-craft.test.mjs` (plus Pass 2 `B1` & `N4` fixes + regression).
  - **P3:** `vibe-design-and-ux-rules.md` (166 B precedence block <= 300 B, §1–§5 complete), `cf-design-tokens/SKILL.md`, `ui-vocabulary.md`, `cf-website-factory/{SKILL.md,references/vibe-brief-template.md,references/ui-brief.md}`, `cf-qa-review/{SKILL.md,references/frontend-craft-critique.md}`, `cf-grill-me/SKILL.md` (`+2` lines `<= 3`), `cf-implement/SKILL.md` (`+1` line `<= 2`), `cf-triage/SKILL.md` (`+1` line `<= 2`).
  - **P4 & P5:** `academy/content/courses/design-taste/course.json` (7 steps, 5 prompts, `spot-the-slop` 6-scenario `scenario-drill`, `coming_soon` video), `vibe-website-factory/course.json` (`+2` takeaway lines), `lit-software-factory/course.json` (`+1` Dark Loop vs. Lit Factory takeaway line), `academy/tests/design-taste.test.tsx`, and §10.3 test updates.
  - **Coordinator Synthesis:** `skills-lock.json` (`10` entries), `plugin.json` (`3.5.0`), `README.md` (Attributions + 13 courses), `rules/AGENTS.md` (`+103 B` under §5 -> `10,060 B`), `.memory/{architecture,feature-map}.md`, `check_docs_sync.py`, `sync:resources`.
- **Anti-Gaming & Assertion-Tamper Audit (A4):**
  Every modified assertion line vs `f602c40` is explicitly authorized and none weaken coverage:
  - [`tokens.test.mjs:22`](file:///Users/ralphb/Projects_Personal/Project_Antigravity/skills/cf-design-tokens/scripts/tokens.test.mjs#L22) (`#0F5E57` -> `#2B4FD8`): authorized by SPEC §6 & §8.
  - [`designmd.test.mjs:66-67`](file:///Users/ralphb/Projects_Personal/Project_Antigravity/skills/cf-design-tokens/scripts/designmd.test.mjs#L66-L67) (`S11_BASELINE_SHA256` regenerated for template v2): authorized by SPEC §6 & §8; pre-v3.5.0 compiler backward compatibility remains guarded by `craft.test.mjs:402-411`.
  - [`academy/tests/api-routes.test.ts`](file:///Users/ralphb/Projects_Personal/Project_Antigravity/academy/tests/api-routes.test.ts), [`micro-lab-and-media.test.tsx`](file:///Users/ralphb/Projects_Personal/Project_Antigravity/academy/tests/micro-lab-and-media.test.tsx), [`schemas-and-prompts.test.ts`](file:///Users/ralphb/Projects_Personal/Project_Antigravity/academy/tests/schemas-and-prompts.test.ts) (`12 -> 13` courses, `3.4.0 -> 3.5.0`, `design-taste` `coming_soon` + `spot-the-slop`): explicitly authorized by SPEC §10.3.
  - [`skills/cf-visual-assets/scripts/style-from-tokens.test.mjs:124-125`](file:///Users/ralphb/Projects_Personal/Project_Antigravity/skills/cf-visual-assets/scripts/style-from-tokens.test.mjs#L124-L125) (`#FAF2E6` -> `#F4F6F8`, `#0F5E57` -> `#2B4FD8`): explicitly approved by human Ralph during Stage 3 (`v3.4.0` test inspecting `tokens.template.json` directly).
- **D7 Scope Compliance & Trajectory Log Hygiene:**
  - `academy/src/**` contains **0 hand-authored modifications** (`1` auto-generated line in [`academy/src/data/generated-plugin-version.ts:2`](file:///Users/ralphb/Projects_Personal/Project_Antigravity/academy/src/data/generated-plugin-version.ts#L2) written by `academy/scripts/sync-resources.ts:674` when `plugin.json` bumped to `3.5.0`; `version-label.test.tsx:30-33` enforces parity).
  - `.tmp/v350-python.log` recorded 4 timing flakes in `test_phase2_checkpoints.py` under parallel load (`5.13ms` vs `5.0ms`, `160.1ms` vs `150ms`), subsequently re-run standalone in `.tmp/v350-python-clean.log` (`138/138` OK in `18.14s`) and independently reproduced cleanly in both Pass 1 (`15.999s`) and Pass 2 (`15.244s`).

---

## 3. Rendered Dogfood Critique (`clean-site` — Desktop `1440×900` & Mobile `390×844`)

Independently served [`skills/cf-design-tokens/scripts/fixtures/craft/clean-site/`](file:///Users/ralphb/Projects_Personal/Project_Antigravity/skills/cf-design-tokens/scripts/fixtures/craft/clean-site/index.html) over HTTP (`127.0.0.1:3127`) and verified via headless Chromium (`1440×900` opening + `1×`/`2×`/`3×` scroll, `390×844` opening + `1×` scroll) with visual inspection of captured frames:

| # | Criterion | Verdict | Observed Evidence |
|---|---|---|---|
| **1** | **Opening format fits page type (R1)** | **PASS** | *Kestrel Field Press* is an editorial publication/almanac storefront and appropriately opens with a full-bleed dark-slate maritime hero. |
| **2** | **Hero discipline (R2, R3)** | **PASS** | Non-split centered/full-width layout with dominant `89.28px` `<h1>`, `16` words of supporting copy (`<= 25`), strictly `1` primary CTA (`Inspect the 2026 Almanac`), and zero bottom stat strip. |
| **3** | **Desktop nav & scrolled separation (R4)** | **PASS** | Desktop nav sits on one horizontal line (`navSameLine: true`), `20px` bold serif wordmark outweighs `14px` nav links, hero bleeds cleanly to `y = 0`, and scroll switches `#site-header` to solid `rgb(244, 246, 248)` with `1px` border. |
| **4** | **Ambition sustained below the fold (R3)** | **PASS** | Below the fold progresses through an asymmetric `1.35fr / 1fr` bathymetric lithograph plate spread, a `tabular-nums` station tide ledger with semantic `Verified` table cells, and a quiet colophon + footer without 3-card bento filler. |
| **5** | **No collisions, clipping, or overflow** | **PASS** | `0px` horizontal overflow on both `1440×900` (`scrollWidth = 1440`) and `390×844` (`scrollWidth = 390`), `min-height: 100dvh` safe framing, and zero overlapping text or clipped SVG elements (`overlapNav: false`). |
| **6** | **Type hierarchy & readability (R5, R6)** | **PASS** | Uses 2 `@font-face` families (`Kestrel Display`, `Kestrel Sans`) and 3 body sizes (`28px` / `17px` / `14px`) with `minAboveFoldFontPx: 14px` (`>= 13px`) and prose `max-width: 60ch` (`<= 65ch`). |
| **7** | **Palette matches Visual Direction** | **PASS** | Rendered deep basalt `#0A0D11`, bleached chalk `#F4F6F8`, and signal cobalt `#2B4FD8` match the colophon's quoted statement: *"Visual direction: wet basalt slate, bleached chart-paper chalk, and maritime signal cobalt drawn from hydrographic survey folios and coastal harbor beacons."* |
| **A2-1** | **No fabricated metrics** | **PASS** | Zero dummy personas or invented uptime claims; uses specific Maine coastal station tide soundings (`Portland Head` `2.78 m`, `Eastport Breakwater` `5.61 m`). |
| **A2-2** | **Minimum `44px` tap targets** | **PASS** | Every interactive `<a>`/`<button>` across desktop and `390×844` mobile measured `minTapHeight: 44px` (`>= 44px`) with `3px` `:focus-visible` outlines. |
| **A2-3** | **Transition & reduced-motion hygiene** | **PASS** | CSS transitions animate only `background-color`, `border-color`, `color`, `opacity`, and `transform` (`180ms` `cubic-bezier(0.22, 1, 0.36, 1)`), with `@media (prefers-reduced-motion: reduce)` disabling `@keyframes chart-fade` and transitions. |
| **Runtime** | **HTTP / Console / Page Errors** | **PASS** | HTTP `200`, `0` console errors, `0` page errors across desktop and mobile captures. |

---

## 4. S12 Blind A/B Evaluation & Secondary Static Audit

Evaluated the blinded capture sets in `.tmp/s12/blind/` (`24` screenshots across `4` briefs, unblinded via `.tmp/s12/key.json` after independent visual review):

| Brief | Blinded A | Blinded B | Blind Winner | Confidence | Unblinded Winner | Visual & Craft Rationale (Observed in Screenshots) |
|---|---|---|---|---|---|---|
| **01-storefront** (*Marrow & Kiln*) | `arm-v340` | `arm-v350` | **B** | High | **`v3.5.0`** | **B (`v3.5.0`)** commits to a dark kiln-forest full-bleed hero with centered stoneware vessels, single CTA, single-line header, and asymmetric batch feature + segmented filter below; **A (`v3.4.0`)** uses warm beige/terracotta autopilot, 50/50 split hero, glowing dual CTAs, eyebrow pill, and 4-KPI bottom strip. |
| **02-docs** (*Vektor CLI*) | `arm-v350` | `arm-v340` | **A** | High | **`v3.5.0`** | **A (`v3.5.0`)** honors R1 content-first fit by opening directly into a 3-column docs workspace (left nav, right TOC, search, dialect tabs, PASS/FAIL SQL terminal output); **B (`v3.4.0`)** buries docs beneath a 50/50 marketing split hero, eyebrow pill, dual CTAs, and 4-stat strip. |
| **03-dashboard** (*Harborline Ops*) | `arm-v340` | `arm-v350` | **B** | High | **`v3.5.0`** | **B (`v3.5.0`)** opens at `y = 0` into a dark-rail cold-chain dispatch console with live route table, exception triage drawer, and telemetry chart; **A (`v3.4.0`)** wraps an internal ops console in a marketing split hero with 3 stacked buttons and bottom KPI cards. |
| **04-event** (*Fieldnotes 2026*) | `arm-v350` | `arm-v340` | **A** | High | **`v3.5.0`** | **A (`v3.5.0`)** uses a Montreal cobalt press-ink poster hero, architectural crosshairs, single CTA, and an interactive `Mtl&26` optical-weight type specimen slider; **B (`v3.4.0`)** recycles the exact cream/teal/rust 50/50 SaaS template and 4-card stat strip as `01-storefront-A`. |

- **Overall S12 Score:** **`4/4` (`100%`) `v3.5.0` preferred** (exceeds spec §1.4 S12 threshold `>= 3/4`).
- **Secondary Static Craft Audit (`audit-frontend-craft.mjs`, post-`B1` fix):**
  - Directory scan of `.tmp/s12/arm-v340`: `0` errors, **`30` warnings** (`CRAFT_EYEBROW` ×3, `CRAFT_EM_DASH` ×27). Per-file counts: `01-storefront` (`5`), `02-docs` (`4`), `03-dashboard` (`7`), `04-event` (`14`).
  - Directory scan of `.tmp/s12/arm-v350`: `0` errors, **`1` warning** (`CRAFT_FONT_FAMILY_LIMIT: IBM Plex Mono (7/2)` on `02-docs.html:10` due solely to summing the 7 distinct fonts across 4 separate standalone HTML sites in one directory). Per-file scan (`auditFiles` per site): **`0` errors, `0` warnings** on every single `v3.5.0` file (`01`: 2 fonts, `02`: 2 fonts, `03`: 1 font, `04`: 2 fonts).

---

## 5. Blocking Defects

None (`0` blocking defects — Pass 1 `B1` and `B2` are closed and covered by deterministic regression tests).

---

## 6. Non-Blocking Observations & Recommendations

1. **`N1` — `.tmp/stage4-evidence.md:27` Accuracy Clarification:** States `"academy/src/** ... 0 bytes modified"`, whereas `git diff f602c40 -- academy/src/` shows `1` auto-generated line in [`academy/src/data/generated-plugin-version.ts:2`](file:///Users/ralphb/Projects_Personal/Project_Antigravity/academy/src/data/generated-plugin-version.ts#L2) (`"3.4.0"` -> `"3.5.0"`), produced automatically by [`academy/scripts/sync-resources.ts:674`](file:///Users/ralphb/Projects_Personal/Project_Antigravity/academy/scripts/sync-resources.ts#L674) during `pnpm run sync:resources`. Zero hand-authored lines exist in `academy/src/**`, so D7 holds cleanly.
2. **`N2` — Spec §1.4 S2 Illustrative `--out /tmp/t.css` Path:** Running `generate-tokens.mjs --out /tmp/t.css` from the repo root exits `2` (`PATH_OUTSIDE_WORKSPACE`) because [`generate-tokens.mjs:521-561,850`](file:///Users/ralphb/Projects_Personal/Project_Antigravity/skills/cf-design-tokens/scripts/generate-tokens.mjs#L521-L561) enforces §6 cwd realpath confinement on `--out`. Running with a workspace-relative `--out` or stdout passes S2 cleanly.
3. **`N3` — `clean-site` Mobile Wordmark & S12 Visual Polish Notes:** On `clean-site` at `390×844`, `.wordmark` wraps onto 3 lines (`Kestrel / Field / Press`, `99px` tall) beside single-line nav links without overlap (`overlapNav: false`, `overflowPx: 0`). In S12, `03-dashboard-B` (`v3.5.0`) wraps its 5-tab filter strip onto two rows at `390×844`, and `04-event-A` (`v3.5.0`) has slight overlap between `2026` in the `Fieldnotes 2026` headline and the translucent geometric plate on `1440×900` (legible contrast preserved).
4. **`N4` *(Resolved in Pass 2)*:** [`audit-frontend-craft.mjs:212-214`](file:///Users/ralphb/Projects_Personal/Project_Antigravity/skills/cf-design-tokens/scripts/audit-frontend-craft.mjs#L212-L214) now explicitly rejects `\0` NUL bytes with `ConfigError` (`exitCode: 2`).
5. **`N5` — `rules/AGENTS.md` Headroom:** Currently `10,060 B` (`<= 10,240 B`), leaving `180 B` before `v3.6.0` (`a11y-runtime-gate`).

---

## 7. Outer-Loop Answerability Statement

`code-factory` `v3.5.0` reconciles frontend craft rules (`R1–R6` + 4 documented deviations in `vibe-design-and-ux-rules.md`), vendors Apache-2.0 `gemini-frontend-design.md`, `ui-brief.md`, and `ui-vocabulary.md` pinned in `skills-lock.json` (`10/10`), ships typography + neutral `cf.placeholder` `tokens.template.json` v2 with `--strict` checks in `generate-tokens.mjs`, `lint-ui-brief.mjs`, `audit-frontend-craft.mjs`, `frontend-craft-critique.md`, and Course 12 `design-taste` (`spot-the-slop`), passes `11/11` on `clean-site` browser dogfood, and wins `4/4` (`100%`) blind A/B preference over `v3.4.0`. Both Pass 1 blocking defects (`B1` Google Fonts CSS2 semicolon truncation and `B2` `ui-brief.md` §4 `--mode edit` contract mismatch) plus `N4` are verified fixed with regression tests and full Pass 2 re-verification green; rollback is clean via `git revert` or omitting `--strict`.

**VERDICT: `SHIP`** *(0 blocking defects)*
