---
name: cf-verify-map
description: >-
  Deterministic Feature Map verification gate: reads .memory/feature-map.md,
  verifies routes, DOM selectors (data-testid), HTTP status codes, zero console
  or uncaught page errors, multi-viewport overflow, and optional WCAG 2.2 AA
  runtime accessibility (--a11y) via headless Playwright (when installed) or
  falls back seamlessly to Antigravity's browser subagent / Chrome DevTools MCP.
  Use before opening a PR, during Stage 4 (cf-qa-review), or after UI/route/API edits.
---

# Skill: Feature Map Verification (`cf-verify-map`)

Verify that every UI route, `data-testid` selector, API contract, and (with `--a11y`) **WCAG 2.2 AA** runtime invariant documented in `.memory/feature-map.md` passes deterministically without console errors, uncaught page exceptions, unexpected `4xx`/`5xx` network failures, or mobile/tablet/desktop horizontal overflow.

## Prerequisites
- `.memory/feature-map.md` exists in the workspace root (scaffold with `cf-bootstrap` if missing).
- Never store plaintext credentials in `.memory/feature-map.md`; read test credentials from `.env.test.local` / environment variables only.
- **Performance & INP cross-links:** For interaction responsiveness diagnosis alongside runtime verification, retrieve `identify-inp-causes` and `break-up-long-tasks` via `modern-web-guidance`.

## Execution Protocol

1. **Read `.memory/feature-map.md`:**
   - Inspect the `App Runtime` section (Frontend/Backend URLs, start commands, Health Check) and the fenced ```` ```json feature-map ```` contract block (including optional target `"a11y"` mode and `"a11yModalTriggers"` specs).
   - If the user scoped verification to one feature (e.g., `auth`), pass `--feature <slug>`. Otherwise verify all targets.

2. **Ensure Local Server Is Running:**
   - Check if the configured `baseUrl` (or `healthCheck`) is already responding with HTTP `200`.
   - If not running, start the dev server in the background (`IsDaemon: true`) using the start command in `.memory/feature-map.md` and confirm readiness before running verification. If boot fails, capture stderr, stop the server, and abort with a **BOOT FAILURE** report.

3. **Run Deterministic Verification (Dual-Mode):**
   - **Mode A — Fast Deterministic Runner (Playwright, when installed in target repo):**
     Run from the package directory containing `node_modules` (e.g., workspace root or `academy/`):
     ```bash
     node "<path-to-this-skill>/scripts/run-verify-map.mjs" \
       --map "<workspace-root>/.memory/feature-map.md" \
       --all-viewports \
       [--feature <slug>] \
       [--a11y] \
       [--wcag-level 2.2|2.1] \
       [--allow-missing-axe]
     ```
     - **`--a11y` Runtime Accessibility Gate (`a11y-checks.mjs` + target-local `@axe-core/playwright`):**
       - Runs zero-dependency runtime checks: ancestor-walking composite contrast (`A11Y_CONTRAST_FAIL`, flagging gradients/images as `needsReview`), keyboard Tab walker (`A11Y_FOCUS_NOT_VISIBLE`, `A11Y_FOCUS_TRAP`, WCAG 2.2 SC 2.4.11 `A11Y_FOCUS_OBSCURED` in `strict` mode), `a11yModalTriggers` focus trap & `Escape` restore (`A11Y_MODAL_TRAP_FAIL`, `A11Y_MODAL_RESTORE_FAIL`), WCAG 2.2 SC 2.5.8 `>= 24×24` CSS px target size with inline-link/spacing exemptions (`A11Y_TARGET_SIZE_FAIL`), visible input label & `aria-labelledby` ID-existence checks excluding `type="hidden"` (`A11Y_ORPHANED_CONTROL`), and document checks (`A11Y_DOC_LANG_MISSING`, `A11Y_DOC_TITLE_MISSING`, `A11Y_VIEWPORT_ZOOM_BLOCKED`, non-blocking `A11Y_REDUCED_MOTION_NOTE`).
       - Resolves `@axe-core/playwright` from `cwd` (`critical`/`serious` -> `A11Y_AXE_VIOLATION` blocking; `moderate`/`minor` -> `warnings`; `incomplete` -> `needsReview`).
       - **`--wcag-level <2.2|2.1>`:** Sets WCAG tag set and 2.2 target-size / obscured-focus rules (default `"2.2"`; invalid values exit `2`).
       - **`--allow-missing-axe`:** Allows built-in `a11y-checks.mjs` to complete with exit `0`/`1` when `@axe-core/playwright` is absent from `cwd`.
       - **Per-target overrides:** `"a11y": "strict" | "baseline" | "skip"` (defaults to `"skip"` when `checkOverflow === false`, else `"strict"`) and `"a11yModalTriggers": [{ triggerSelector, modalSelector, closeKey? }]` (max 5 per target).
     - **Exit `0` (`PASS`):** All targets, selectors, console/pageerror/network, overflow, and (when `--a11y`) blocking accessibility checks passed.
     - **Exit `1` (`FAIL` / `VERIFICATION_FAIL`):** Review the structured JSON output (including `a11y.blocking`, `a11y.warnings`, `a11y.needsReview`) and preserved screenshots under `.tmp/verify-screenshots/fail-*.png`. **Do NOT delete failure screenshots before reporting.** Route failing selectors into [../cf-qa-review/references/a11y-debugging.md](../cf-qa-review/references/a11y-debugging.md).
     - **Exit `2` (`CONFIG_ERROR`):** Fix malformed JSON/schema in `.memory/feature-map.md` (including `a11y` / `a11yModalTriggers`) or invalid CLI flags.
     - **Exit `3` (`PLAYWRIGHT_UNAVAILABLE` or `AXE_UNAVAILABLE`):** Playwright/Chromium is absent, OR `--a11y` was passed without `@axe-core/playwright` installed in `cwd` and without `--allow-missing-axe` (built-in `a11y-checks.mjs` still runs and emits JSON `results[]` before returning `3`). Do **not** force an unapproved install—immediately execute **Mode B** / live diagnosis per [../cf-qa-review/references/a11y-debugging.md](../cf-qa-review/references/a11y-debugging.md).
   - **Mode B — Zero-Dependency Fallback (Antigravity `browser` Subagent / `chrome-devtools-plugin`):**
     - Delegate the exact routes, `data-testid` selectors, and multi-step **Golden Happy Paths** from `.memory/feature-map.md` to the built-in `browser` subagent (and `chrome-devtools-plugin` when available) across **375px**, **768px**, and **1440px** viewports.
     - When `--a11y` was requested, run the diagnostic workflow in [../cf-qa-review/references/a11y-debugging.md](../cf-qa-review/references/a11y-debugging.md) (`take_snapshot`, `list_console_messages` `types: ["issue"]`, `lighthouse_audit` filtered via `node -e`, `press_key` `Tab`/`Escape`, and corrected `evaluate_script` snippets — never mark contrast PASS from screenshots alone).
     - Report any missing selectors, console errors, failed network requests, overflow, or WCAG 2.2 AA defects identically.

4. **Multi-Step Golden Happy Paths (Optional Flows):**
   - For interactive mutations (forms, auth flows, modal imports), either run them via the `browser` subagent or execute a temporary Playwright flow script inside `.tmp/flows/` and remove `.tmp/flows/` after completion (keeping `.tmp/verify-screenshots/` whenever any check fails).

5. **Cleanup & Report:**
   - Stop any temporary dev server started solely for this verification run (leave pre-existing user dev servers untouched).
   - Output the structured **Verification Report** below. Never claim `PASS` if any console error, uncaught page error, unexpected `>= 400` response, missing selector, horizontal overflow, or blocking `a11y` defect occurred.

## Required Output Format

```markdown
### Feature Map Verification Report: [PASS | FAIL]
- **Mode:** [Playwright Deterministic | Browser Subagent Fallback]
- **Scope:** [All Features | `<feature-slug>`]
- **Checks Passed:** X / Y (across viewports)
- **Console Errors:** [0 | exact text & route]
- **Uncaught Page Errors:** [0 | error message & route]
- **Unexpected Network Failures (4xx/5xx):** [0 | METHOD URL -> STATUS]
- **Missing Selectors:** [0 | missing selector & route]
- **Horizontal Overflow:** [0px | route, viewport & overflow px]
- **Accessibility Gate (WCAG 2.2 AA):** [N/A (--a11y omitted) | PASS | FAIL (A11Y_* codes & selectors) | AXE_UNAVAILABLE -> live diagnosis]
- **Failure Screenshots:** [None | `.tmp/verify-screenshots/fail-...png`]
```
