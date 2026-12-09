# Feature Spec: Academy Course 15 — Design Archaeology (`design-archaeology`)

**Status:** Locked (Follow-up to ADR-0015 & `plans/cf-design-extract-spec.md`)  
**Date:** 2026-12-09  
**Related ADRs:** [ADR-0010 (DESIGN.md Contracts)](../.memory/decisions/0010-design-md-contracts-and-pinned-upstream-adapter.md), [ADR-0015 (`cf-design-extract` & SSRF Guard)](../.memory/decisions/0015-design-extract-brownfield-skill-and-ssrf-guard.md)  
**Baseline:** `code-factory` `v3.7.0` (`22` root skills, `15` Academy courses `00–14`, `100%` root-skill traceability).

---

## 1. Goals & Non-Goals

### Goals
- **G1 — Dedicated Brownfield Extraction Course (`Course 15`):** Deliver the deferred *Design Archaeology* curriculum from ADR-0015 (`academy/content/courses/design-archaeology/course.json`) teaching brownfield codebase extraction, hardened live-URL extraction, DNS-resolved SSRF defense, `oklch`/`display-p3` normalization, explicit `unknown` markers, and chaining `DESIGN.md` into `cf-design-tokens` WCAG gates.
- **G2 — Hands-On Scenario Drill (`design-archaeology-drill`):** Reuse the validated `scenario-drill` micro-lab engine (`6` realistic brownfield/SSRF/sandbox/token-bridging drills) with zero new runtime dependencies or `rules/AGENTS.md` byte-budget growth (`+0 B`).
- **G3 — Real Dogfood Proof Gallery:** Include real `extract-live-url.mjs` extraction output captured from dogfooding `gt-alpaca-website` (`375/768/1440px`, `0px` overflow, `dmSans`/`fraunces`, `#211916` on `#faf2e6`).
- **G4 — Visual Emblem & Verification Parity:** Add a token-only SVG emblem for `design-archaeology` in `CourseEmblem.tsx`, update `.memory/feature-map.md`, add `academy/tests/design-archaeology.test.tsx`, update `15 → 16` course-count assertions, and verify `verify-stack.sh --coverage` + `verify:map --a11y`.

### Explicit Non-Goals
- Zero new root skills (root skill count remains `22/22`), zero new npm/PyPI dependencies, zero edits to `rules/AGENTS.md` (`10,075 B <= 10,240 B`), and zero backend/database changes (`academy/` stays 100% stateless).

---

## 2. Course Bundle & UI Contract
- **Course Metadata:** `id/slug: "design-archaeology"`, `number: 15`, `level: "intermediate"`, `estimatedMinutes: 50`, `accentTone: "violet"`, `threeScenePreset: "harness-constellation"`, `video: { provider: "coming_soon" }`.
- **Steps (6 ELI5 + Pro):**
  1. *Brownfield Discovery: Source Mode Before Live URLs* (`skills/cf-design-extract/SKILL.md`)
  2. *Framework Maps: Finding Tokens Across 5 Stacks* (`skills/cf-design-extract/references/framework-extraction-map.md`)
  3. *DNS-Resolved SSRF Defense & Per-Hop Redirect Blocking* (`skills/cf-design-extract/scripts/ssrf-guard.mjs`)
  4. *Fail-Closed Chromium Sandbox, Exit 3 Fallback & 3-Viewport Capture* (`skills/cf-design-extract/scripts/extract-live-url.mjs`)
  5. *Honest `unknown` Markers, Color Normalization & Live Dogfood Proof* (`skills/cf-design-extract/scripts/extract-live-url.mjs` + real `gt-alpaca-website` Proof Gallery)
  6. *Chaining Extracted `DESIGN.md` Into `design-bridge` & WCAG Gates* (`skills/cf-design-tokens/scripts/design-bridge.mjs`)
- **Prompt Vault (5 Cards):** `da-prompt-source-extract`, `da-prompt-live-url-extract`, `da-prompt-ssrf-audit`, `da-prompt-bridge-tokens`, `da-prompt-brownfield-qa`.
- **`data-testid` Contract:** `course-card-design-archaeology` (synced into `.memory/feature-map.md`).

---

## 3. Verification Oracles
1. `cd academy && pnpm run sync:resources && bash ../skills/cf-next-verify/scripts/verify-stack.sh . --coverage` (`16` courses, `22/22` traceability, `0` warnings/violations).
2. `cd academy && pnpm run verify:map --a11y` against live local build (`0` blocking WCAG 2.2 AA violations across `375/768/1440px`).
3. `python3 scripts/check_docs_sync.py --changed` + `wc -c rules/AGENTS.md` (`<= 10,240 B`).
