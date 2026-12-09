---
name: cf-qa-review
description: >-
  Stage 4 of the Enterprise Code Factory SDLC: runs static analysis, type
  checking, test coverage, independent security/invariant review, and browser
  visual UI/UX auditing (375px, 768px, 1440px), producing .memory/qa-report.md.
  Use after Stage 3 implementation and before staging deployment.
---

# Skill: Stage 4 — QA, Security Scan & UI/UX Visual Audit

Verify quality, security, accessibility, and visual fidelity before staging deployment.

## Steps

1. **Automated Code Quality & Security Checks:**
   Run the project's applicable checks:
   - **TypeScript / Zod Core:**
     - Linter: `npm run lint` (or `npx eslint .` / `npx biome check .`)
     - Typechecker: `npx tsc --noEmit`
     - Unit & integration tests with coverage: `npm test -- --coverage` (or `npx vitest run --coverage`)
     - Dependency / SAST audit: `npm audit --audit-level=high` (or `ruff check` / `pytest --cov` / `pip-audit` for Python; `cargo clippy` / `cargo test` for Rust)
     - Architecture boundary check *(when `.dependency-cruiser.*` is present)*: `npx depcruise src --config .dependency-cruiser.cjs` (also run automatically by `cf-next-verify`).
     - Verify every external API/webhook/RPC boundary validates payloads with Zod (or Pydantic/Valibot) schemas rather than raw `as` type assertions.
   - **Cloudflare Workers** *(when `wrangler.jsonc` / `wrangler.toml` is present)*:
     - Regenerate & verify typed bindings: `npx wrangler types` followed by `npx tsc --noEmit`
     - Bundle & binding dry-run check: `npx wrangler deploy --dry-run`
     - Confirm zero in-memory cross-request state and valid webhook signature verification.
   - **Vercel Functions / Next.js** *(when `vercel.json` / `next.config.*` is present)*:
     - Production build verification: `npx vercel build` (or `npm run build`)
     - Verify Edge routes avoid Node-only APIs, serverless routes declare `maxDuration`, and no server secrets leak via `NEXT_PUBLIC_*`.
   - **Supabase Edge Functions & Postgres** *(when `supabase/` is present)*:
     - Schema drift check: `npx supabase db diff`
     - Typecheck Edge Functions: `deno check supabase/functions/**/*.ts` (when Deno is installed)
     - Verify every public/user table has `ENABLE ROW LEVEL SECURITY` with explicit RLS policies and zero `service_role` keys in client code.
2. **Independent Dual-Axis Review (Output + Trajectory via `cf-eval`):**
   - Never let the generator grade its own homework: inspect `git diff` via a fresh `cf-reviewer` subagent decoupled from the implementation context.
   - Grade **Output Quality** against every invariant in `rules/AGENTS.md` (zero hardcoded secrets, runtime schema validation at boundaries, parameterized queries / no shell concat, pagination limits, HTTP timeouts/retries, WCAG 2.2 AA, deterministic tests, edge-case coverage).
   - Grade **Execution Trajectory** per `skills/cf-eval/SKILL.md`: verify strict spec/partition adherence, anti-gaming oracle honesty (zero weakened tests or silenced lint/type rules), cross-viewport blind-spot protection, and Human-Lit compliance on security/auth/infra/dependency changes.
   - **Bundled `run_workflow` Gate (`workflows/cf-qa-gate/workflow.py`):** To orchestrate `cf-reviewer` (`pro`), `cf-tester`, and optional 3-viewport `browser` (`flash`) in parallel and emit a strict JSON-schema `SHIP`/`BLOCK` verdict, run `run_workflow(ScriptPath="<plugin-root>/workflows/cf-qa-gate/workflow.py", Args={"target_dir": ".", "verify_cmd": "...", "run_a11y_gate": true, "mwg_legacy_scan": "warn"}, Description="Stage 4 QA Gate")` (omit `"run_a11y_gate"`/`"mwg_legacy_scan"` or set `false`/`"off"` when no UI/frontend source exists).
   - **Modern Web Guidance `legacy-scan` triage:** Run `node skills/cf-next-verify/scripts/mwg-adapter.mjs legacy-scan --target <src> --mode warn --json` (or pass `"mwg_legacy_scan": "warn"` to `cf-qa-gate`; skips cleanly if uncached). Triage every finding against its `verifierRubric` (`keepWhen` / `dropWhen`) and record the Keep/Drop disposition in `.memory/qa-report.md` without deleting intentional fallbacks to game the count to `0`.
   - **Design-regression gate:** when `DESIGN.md` exists, also pass `"design_md_base_ref": "<base-ref>"`. A `designmd-adapter.mjs diff` regression (or a new lint error) is a **BLOCK**; if the adapter isn't installed, the gate is skipped and recorded as non-blocking.
   - **Visual-asset provenance gate:** when `design/assets/assets.manifest.json` or generated imagery exists, run `node skills/cf-visual-assets/scripts/audit-visual-assets.mjs --root . --json` (or pass `"visual_assets_manifest"` to `workflows/cf-qa-gate/workflow.py`) — any C2PA stripping, missing Human-Lit approval, hash/dimension mismatch, or missing alt text is a **BLOCK**.
   - **Frontend-craft gate:** run `node skills/cf-design-tokens/scripts/audit-frontend-craft.mjs --dir <src>` (greenfield builds add `--strict`); errors fail Stage 4, and warnings must be listed in `.memory/qa-report.md` with an explicit disposition.
3. **Feature Map Smoke & Accessibility Gate + Visual UI/UX Audit (if UI/route/API files were modified):**
   - Verify `.memory/feature-map.md` was updated in the same commit whenever routes, endpoints, or `data-testid` selectors changed (including `a11y` modes and `a11yModalTriggers`).
   - Run `cf-verify-map` against `.memory/feature-map.md` (`--all-viewports --a11y`, optional `--wcag-level <2.2|2.1>` defaulting to `2.2`, and `--allow-missing-axe` only when `@axe-core/playwright` is unavailable and live diagnosis covers ARIA) as the deterministic pre-flight gate. On exit `1` or exit `3` (`PLAYWRIGHT_UNAVAILABLE` / `AXE_UNAVAILABLE`), follow [references/a11y-debugging.md](./references/a11y-debugging.md) using `chrome-devtools-plugin` (`take_snapshot`, `list_console_messages`, `lighthouse_audit`, `press_key`, corrected `evaluate_script` snippets) or the `browser` subagent fallback.
   - Start the local dev server (as a daemon/background process if not already running).
   - Delegate visual inspection to the **`browser` subagent** to open the modified pages and verify:
     - Rendered frontend craft critique (`1440×900` opening + scrolled, `390×844` mobile) per [references/frontend-craft-critique.md](./references/frontend-craft-critique.md)
     - Responsive rendering at **Mobile (375px)**, **Tablet (768px)**, and **Desktop (1440px)**
     - Loading, Error, and Empty UI states + layout stability (no obvious CLS)
     - **WCAG 2.2 AA** compliance (keyboard Tab progression & `:focus-visible` indicators, non-obscured focus SC 2.4.11, `>= 24×24` target size SC 2.5.8, modal focus trap/Escape restore, valid labels & `aria-labelledby` IDs, ancestor-composited contrast `>= 4.5:1` / `>= 3.0:1` large text) per [references/a11y-debugging.md](./references/a11y-debugging.md) — never mark contrast PASS from a screenshot alone
     - Zero uncaught JavaScript console errors or failed network requests
4. **Write `.memory/qa-report.md`:**
   Include:
   - Command results summary (lint, typecheck, tests & coverage, SAST/audit)
   - Invariant compliance checklist (Pass / Fail with file:line citations)
   - Browser visual QA summary & screenshot references (or "N/A — no UI changes")
   - Blocking defects (must fix before Stage 5) vs. non-blocking observations
5. **Stage 4 Outer-Loop Sign-Off Gate (Quality / Verdict / Answerability)** — Confirm with the user:
   - **Quality:** Are all unit, integration, build, SAST, and 3-viewport browser checks 100% green?
   - **Trajectory & Verdict:** Did independent `cf-reviewer` / `cf-eval` verification confirm zero oracle-gaming and zero blocking defects?
   - **Answerability:** Can the engineer clearly explain why this change exists, why it is safe, and how to roll it back?
