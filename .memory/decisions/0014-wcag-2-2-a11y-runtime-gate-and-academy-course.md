# ADR-0014: WCAG 2.2 AA Runtime Accessibility Gate, Chrome DevTools Diagnostic Integration & Academy Course 13

**Date:** 2026-12-07  
**Status:** Accepted  
**Related Spec:** [`plans/a11y-runtime-gate-spec.md`](file:///Users/ralphb/Projects_Personal/Project_Antigravity/plans/a11y-runtime-gate-spec.md)  
**Research Input:** [`a11y-debugging-evaluation.md`](file:///Users/ralphb/.gemini/antigravity/brain/9204a4b0-4161-4836-9381-7137357e6ca7/a11y-debugging-evaluation.md) (Stage 1 evaluation of `ChromeDevTools/chrome-devtools-mcp` @ `dff6128`, v1.15.0, skill `a11y-debugging`, Apache-2.0)  
**Extends:** [`0004-feature-map-and-architecture-boundary-verification.md`](file:///Users/ralphb/Projects_Personal/Project_Antigravity/.memory/decisions/0004-feature-map-and-architecture-boundary-verification.md), [`0010-design-md-contracts-and-pinned-upstream-adapter.md`](file:///Users/ralphb/Projects_Personal/Project_Antigravity/.memory/decisions/0010-design-md-contracts-and-pinned-upstream-adapter.md), [`0012-reconciled-frontend-craft-rules-and-vendored-upstream.md`](file:///Users/ralphb/Projects_Personal/Project_Antigravity/.memory/decisions/0012-reconciled-frontend-craft-rules-and-vendored-upstream.md)

> [!NOTE]
> **Roadmap Sequencing:** `v3.2.0` (Course 09, ADR-0013) is committed; `v3.3.0` (`DESIGN.md`, Course 10, ADR-0010), `v3.4.0` (`cf-visual-assets`, Course 11, ADR-0011), and `v3.5.0` (Frontend Craft, Course 12, ADR-0012) precede this work. This ADR and its spec target **`v3.6.0` / Course 13 (`accessible-by-default`)**.

---

## Context

`code-factory` currently checks accessibility at two disconnected layers:
1. **Static policy & token compile-time:** `rules/AGENTS.md` §5.2 declares WCAG rules in prose, and `skills/cf-design-tokens/scripts/generate-tokens.mjs` checks solid and `x-cf-backdrop` token contrast at build time.
2. **Ad-hoc visual review:** `skills/cf-qa-review/SKILL.md` delegates visual inspection to the `browser` subagent. Nothing deterministically verifies the **rendered DOM** across `375px`, `768px`, and `1440px` for ARIA validity, ancestor-composited contrast, keyboard Tab order, visible `:focus-visible` indicators, modal focus trapping, WCAG 2.2 target sizes, or obscured focus.

Evaluating `ChromeDevTools/chrome-devtools-mcp/skills/a11y-debugging` (`dff6128`, Apache-2.0) established two facts:
- **Strong diagnostic method:** Using the browser accessibility tree (`take_snapshot`) as ground truth, filtering Lighthouse JSON outside model context, checking native browser `issue` messages, and walking focus with `press_key` (`Tab`/`Shift+Tab`) are superior to screenshot inspection.
- **Unreliable runtime snippets (Defects D1–D7):** Its contrast snippet parses `rgba(0, 0, 0, 0)` (CSS `transparent`) as opaque black `[0, 0, 0]` without resolving ancestor backgrounds; its orphaned-input snippet misses `type="hidden"` and broken `aria-labelledby` targets; its viewport/reduced-motion snippets report raw strings or browser state rather than page support; its 48×48 tap target does not align to a WCAG criterion; and it outputs prose rather than a machine-checkable `PASS`/`FAIL` verdict.

---

## Decisions & Trade-Off Analysis

### 1. Hybrid Tooling Architecture (Install Plugin + Pinned Target-App `axe-core` + Build Custom Runtime Oracles)
- **Decision:**
  1. **Install official `chrome-devtools-plugin` (`antigravity-plugins-official/plugin/chrome-devtools-plugin`):** Provides CDP/Lighthouse/accessibility-tree tools and ships its own `a11y-debugging` skill. Do **not** duplicate that skill inside `code-factory`.
  2. **Approve `axe-core` (`@axe-core/playwright`, MPL-2.0) in target apps only:** Approved by human sign-off (2026-12-07) strictly as an **unmodified, pinned `devDependency`** in consumer target apps (including `academy/` for dogfooding), resolved via `createRequire` from `cwd` identically to `playwright` in `run-verify-map.mjs`. Under MPL-2.0, file-level weak copyleft applies only to modified MPL files; unmodified test-time execution introduces zero copyleft propagation into target application code and keeps the `code-factory` plugin root at **zero runtime dependencies**. No modifications to `axe-core` files are permitted without a separate review.
  3. **Build deterministic runtime checks ourselves (`skills/cf-verify-map/scripts/a11y-checks.mjs`):** Reuse `parseColor`, `compositeOver`, and `relativeLuminance` from `cf-design-tokens/scripts/generate-tokens.mjs` to implement ancestor-walking composite contrast, a keyboard Tab walker (order, `:focus-visible` delta, focus traps, SC 2.4.11 focus-not-obscured, `a11yModalTriggers`), SC 2.5.8 `24×24` target-size checks (exempting inline prose links and 24px spacing clearance), label/`aria-labelledby` reference checks, and real document/reduced-motion checks.
  4. **Adapt diagnostic playbook in `skills/cf-qa-review/references/a11y-debugging.md`:** Provide corrected diagnostic snippets (fixing D1–D5) and route live diagnosis through the installed `chrome-devtools-plugin` (or `browser` subagent fallback). Register in `skills-lock.json` under Apache-2.0 attribution.
- **Rejected Alternatives:**
  - *Vendoring upstream `a11y-debugging` verbatim:* Re-introduces contrast false positives/negatives (D1) and duplicates the installed plugin's skill.
  - *Rebuilding an ARIA rules engine from scratch:* `axe-core` maintains 90+ WCAG rules with a zero-false-positive design; reimplementing ARIA conformance in-house would be brittle and incomplete.
  - *Bundling `axe-core` inside the `code-factory` plugin:* Violates the plugin's zero-dependency architecture.
- **Consequences:** Deterministic runtime verification with zero plugin dependencies. Trade-off: consumer repos running `--a11y` with `axe` must install `@axe-core/playwright` (pinned); when missing, `cf-verify-map --a11y` still executes the built-in zero-dep runtime checks and exits `3` (`AXE_UNAVAILABLE`, falling back to Chrome DevTools MCP / `browser`) unless `--allow-missing-axe` is passed.

### 2. Upgrade Normative Baseline to WCAG 2.2 AA
- **Decision:** Upgrade `rules/AGENTS.md` §5.2 and all automated/manual QA gates from **WCAG 2.1 AA** to **WCAG 2.2 AA** (approved by human sign-off 2026-12-07). WCAG 2.2 AA is a strict superset of 2.1 AA and adds concrete machine-testable criteria including SC 2.5.8 Target Size (Minimum `24×24` CSS px) and SC 2.4.11 Focus Not Obscured (Minimum).
- **Rejected Alternative:** Keeping 2.1 AA only or using web.dev's `48×48` heuristic as a blocking gate (would fail valid compact UI controls and disagree with the stated WCAG level).
- **Consequences:** One concise update in `rules/AGENTS.md` §5.2 (staying under the `10,240 B` cap); `48×48` remains an advisory UX recommendation in `cf-qa-review/references/a11y-debugging.md`, while `24×24` (with WCAG inline/spacing exemptions) is the deterministic gate.

### 3. Extend `cf-verify-map` & `cf-qa-review` Instead of Adding a New Skill
- **Decision:** Keep the skill count unchanged (adds **0** new top-level skills) by adding `--a11y` to `cf-verify-map` and diagnostic references to `cf-qa-review` + `cf-eval`.
- **Rejected Alternative:** Creating a standalone `cf-a11y` skill (increases always-on skill-table context cost and duplicates Stage 4 verification entrypoints).

### 4. Academy Course 13 (`accessible-by-default`) + Dogfood Proof Artifacts
- **Decision:** Add Course 13 with a dedicated `a11y-oracle-lab` micro-lab in `academy/src/lib/schemas.ts`, `micro-lab-engine.ts`, and `InteractiveMicroLab.tsx`, teaching human judgment boundaries (accessibility tree vs DOM, D1 oracle-honesty debugging, keyboard sprint, 15-minute screen-reader pass, and alt-text/reading-order review). Dogfood `cf-verify-map --a11y` on `academy/` first and embed the real `BLOCK → fix → SHIP` proof artifacts in Course 13.

---

## Verification & Rollback Summary
- **Oracles:** Node `--test` fixture suite (`transparent-bg`, `glass-backdrop`, `focus-trap`, `obscured-focus`, `small-target`, `broken-labelledby`, `axe-mock`, `missing-axe` exit `3`), `python3 -m unittest discover -s hooks -p "test_*.py"`, `python3 hooks/verify_skills_lock.py --json`, `python3 scripts/check_docs_sync.py --changed`, `cd academy && pnpm run sync:resources && bash ../skills/cf-next-verify/scripts/verify-stack.sh . --coverage && pnpm audit --audit-level=high && pnpm run verify:map -- --a11y`, plus decoupled `cf-reviewer` (`cf-eval`) + 3-viewport `browser` QA.
- **Rollback:**
  - *Runtime:* Omit `--a11y` in `verify:map` and set `run_a11y_gate: false` in `cf-qa-gate` (existing non-a11y flows unchanged).
  - *Git:* `git revert <commit-sha>` cleanly reverts the plugin additions and `academy/` changes.
