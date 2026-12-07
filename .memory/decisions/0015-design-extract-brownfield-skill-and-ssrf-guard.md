# ADR-0015: Brownfield `cf-design-extract` Skill with Project-Local Playwright and DNS-Resolved SSRF Guard

**Status:** Accepted (2026-12-07, locked with `plans/cf-design-extract-spec.md`)  
**Date:** 2026-12-07

## Context
Code Factory `v3.3.0` (ADR-0010) established `DESIGN.md` as the human-authored design contract and shipped `designmd-adapter.mjs`, `design-bridge.mjs`, and composite WCAG contrast enforcement inside `cf-design-tokens`. However, there is no brownfield discovery workflow to reverse-engineer a `DESIGN.md` from an existing frontend repository or a live reference URL.

Evaluating Google Labs' `stitch::extract-design-md` (`google-labs-code/stitch-skills` @ `7a82e1b`, Apache-2.0) showed a strong extraction methodology, but three blockers against Code Factory invariants:
1. Runtime unpinned `npm install puppeteer` (violates zero-dep plugin & HITL dependency rules).
2. No SSRF protection on live URLs (`localhost`, RFC1918, and `169.254.169.254` allowed) and automatic `--no-sandbox` fallback.
3. Single `1920×1080` viewport capture with no deterministic WCAG/schema verification gate.

## Decision
1. **Standalone Skill (`skills/cf-design-extract/`):** Create a dedicated Stage 1 discovery skill (`SKILL.md ≤ 4 KB`) that outputs a `@google/design.md@0.4.0`-compatible `DESIGN.md` (with explicit `unknown` markers for unobserved dimensions) and chains directly into the existing `cf-design-tokens` verification pipeline (`designmd-adapter.mjs` → `design-bridge.mjs` → `generate-tokens.mjs`).
2. **Project-Local Playwright (Zero Plugin Dependencies):** Reuse the `cf-verify-map` resolution pattern (`loadPlaywright(cwd)`). When Playwright or Chromium is absent, exit `3` (`PLAYWRIGHT_UNAVAILABLE`) so the agent falls back to Antigravity's built-in `browser` subagent. Never install Puppeteer or run `npm install` at runtime.
3. **DNS-Resolved SSRF Guard & Fail-Closed Sandbox (`scripts/ssrf-guard.mjs`):** Resolve target hostnames via `dns.lookup(..., { all: true })` and block all loopback, link-local/cloud metadata (`169.254.0.0/16`, `fe80::/10`), and RFC1918/CGNAT/ULA ranges (including IPv4-mapped IPv6 `::ffff:...`), on both initial navigation and HTTP redirects. Require explicit `--allow-local` for `localhost`/loopback dev servers while keeping metadata and private ranges unconditionally blocked. Hard-fail (`SANDBOX_LAUNCH_FAILED`) if Chromium's OS sandbox is unavailable.
4. **3-Viewport Capture & Apache-2.0 Attribution:** Capture `375×812`, `768×1024`, and `1440×900` viewports plus `:focus-visible` and same-origin `@media` breakpoints. Record Apache-2.0 attribution in root `NOTICE` for color-normalization helpers ported from `google-labs-code/stitch-skills` @ `7a82e1b`.
5. **Minimal Traceability Link (Deferred Academy Course):** Add one traceability prompt card (`skillRef: "cf-design-extract"`) in Course 10 so the repo's filesystem-backed 100% root-skill traceability test stays green; defer the full "Design Archaeology" Academy course and micro-labs to a separate spec.

## Alternatives Considered
- **Extend `cf-design-tokens` instead of a standalone skill:** Rejected to keep Stage 1 discovery cleanly separated from Stage 2/3 token compilation and enforcement, and to keep `cf-design-tokens/SKILL.md` focused.
- **Install/bundle Puppeteer in a user-scoped cache:** Rejected because project-local Playwright is already standardized in `cf-verify-map` and `academy/`, avoiding a second headless browser stack and HITL dependency approval.
- **Vendor `stitch-design` wholesale:** Rejected due to 20 KB `SKILL.md` bloat, `.stitch/` coupling, and unhardened SSRF/sandbox behavior.

## Consequences
- **+** Enables brownfield onboarding from any frontend repo or live URL straight into the existing `DESIGN.md` → `tokens.json` → WCAG gate pipeline.
- **+** Zero new plugin dependencies and zero silent network installs.
- **−** Live-URL mode requires either project-local Playwright or fallback to the `browser` subagent.
- **−** Adds a 21st root skill, requiring a 1-card traceability link in Course 10 and a `check_docs_sync.py --write` refresh.
