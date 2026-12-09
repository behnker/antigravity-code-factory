# Antigravity Enterprise Code Factory Plugin

Global Antigravity plugin implementing the **Enterprise Code Factory Blueprint (v3.7.0)** — Spec-Driven Development (SDD), invariant quality gates (Security, Scalability, UI/UX, WCAG 2.2 AA runtime accessibility via `cf-verify-map --a11y`, Frontend Craft, Modern Web Guidance pinned `mwg-adapter.mjs` Keep/Drop triage, Testing, Edge/Serverless runtimes, and Lit Software Factory / Loop Engineering), persistent `.memory/` handovers & living Feature Maps, 5 least-privilege subagent personas, a **7-hook, 5-event Core Lifecycle Hooks** engine (pure Python 3 stdlib, zero external dependencies, including pre-turn Git-Shadow checkpoints and `force_ask` visual-asset sign-off protection), a `0600` Unix-socket telemetry & auto-memory sidecar, bundled `run_workflow` SDLC pipelines, an interactive **Mission Control MCP App** (`ui://mission-control/app.html`), an opt-in companion `code-factory-lsp` plugin (`cf-code-intel`), a budget-capped headless CI runner (`scripts/cf-ci-runner.py` with SARIF 2.1.0 & JUnit XML), **DESIGN.md design contracts** (pinned `@google/design.md` adapter, blended-contrast & design-regression gates, brownfield `cf-design-extract`), **Frontend Craft** (reconciled R1–R6 design rules, vendored pinned `gemini-frontend-design` reference, typography tokens & neutral placeholder template v2, `audit-frontend-craft.mjs`, `lint-ui-brief.mjs`, and rendered browser critique rubric), **governed visual asset briefs & C2PA provenance gates** (`cf-visual-assets`) with a hash-pinned `skills-lock.json` (`hooks/verify_skills_lock.py`), a **22-skill** SDLC, Git-Shadow Rewind, Website Factory (Brownfield Design Extraction, Token-First Design, Visual Assets, Three.js Craft, SEO/AEO/GEO), Feature Map & WCAG 2.2 AA Runtime Verification, Architectural Boundary, and Dual-Axis Eval pipeline, and **16 live courses** in the Antigravity Academy across all projects.

## Structure

- `plugin.json` — Plugin manifest and metadata (`v3.7.0`)
- `mcp_config.json` & `mcp-apps/mission-control/` — Interactive **Mission Control MCP App** (`mission-control` stdio server via `${PLUGIN_ROOT}`, zero user variables, single-file `ui://mission-control/app.html` with strict `default-src 'none'` CSP, `aux_pane` + `global` entrypoints, and `visibility: ["app"]` tools for live `.memory/`, two-phase confirmed `cf-rewind` restores, and sidecar telemetry)
- `plugins/code-factory-lsp/` — Opt-in companion plugin (`plugin.json`, `mcp_config.json` with scoped `mcpServers.<name>.variables`, `skills/cf-code-intel/SKILL.md`, and read-only `scripts/check-lsp-prereqs.sh --json`) adding compiler-backed LSP (`mcp-language-server` + `vtsls`/`pyright`/`gopls`) and structural AST search (`ast-grep`) without coupling host binaries into base `code-factory`
- `scripts/cf-ci-runner.py` & `templates/github/cf-pr-gate.yml` — Pure Python 3 stdlib budget-capped headless CI runner wrapping `agy -p --output-format stream-json --sandbox` with client-side `--max-turns`, `--max-seconds`, and `--max-budget-usd` circuit breakers, strict `SHIP`/`BLOCK` JSON verdict validation, secret redaction, JUnit XML, and SARIF 2.1.0 output, paired with a least-privilege read-only GitHub Actions PR gate workflow
- `assets/logo.svg` — Plugin icon
- `rules/AGENTS.md` — Always-on global invariants (`<= 10 KB` budget covering Security, Scalability, UI/UX, Testing, Cloudflare/Vercel/Supabase edge & serverless guardrails, and Lit Software Factory governance) and `.memory/` session protocol
- `agents/` — 5 least-privilege subagent personas with explicit `tools:` frontmatter (`cf-architect`, `cf-backend`, `cf-frontend`, `cf-reviewer`, `cf-tester`; Stage 4 visual QA uses Antigravity's built-in `browser` subagent)
- `hooks.json` & `hooks/` — **7 Named Hooks Across 5 Lifecycle Events** (pure Python 3 stdlib) + atomic state store:
  - **Atomic Per-Conversation State (`hooks/hook_state.py`):** `0700`/`0600`-permissioned JSON state under `$PLUGIN_DATA/conversations/<cid>.json` with strict `conversationId` sanitization, secret redaction, `24h` TTL pruning, checkpoint JSONL storage, and `<10ms` fail-open sidecar event emitter + local spool
  - **`SessionStart` (`hooks/session-start.py`):** auto-hydrates `.memory/handover.md` (`<= 3 KB`), optional `.memory/auto-memory.md` (`<= 200` lines / `<= 3 KB`), and `git status --short --branch` (`1.0s` timeout)
  - **`PreToolUse` (`hooks/hitl-gate.py` + `hooks/secret-guard.py` + `hooks/checkpoint-hook.py`):** fail-closed `<50ms` HITL `force_ask` gate on 11 high-impact command classes with transparent safe `overwrite` (`git --no-pager`, `curl --max-time 5`), `<20ms` secret & `NEXT_PUBLIC_*`/`VITE_*`/`service_role` leak blocker, and `<=150ms` per-turn deduplicated `git stash create` snapshots (`cf-rewind`)
  - **`PostToolUse` -> `PreInvocation` (`hooks/post-tool-feedback.py` + `hooks/pre-invocation.py`):** deterministic two-stage `<2s` single-file syntax/lint feedback bridge (`compile`/`PyCF_ALLOW_TOP_LEVEL_AWAIT` for `workflows/`/`ruff`/`eslint`/`node`/`json`/`bash -n`), turn-15+ context-hygiene compaction reminder, 5-failure runaway loop-breaker (`terminationBehavior: "terminate"`), and non-blocking sidecar telemetry emits
  - **`Stop` (`hooks/stop-gate.py`):** mathematically bounded single-shot verification gate prompting for typecheck/lint/test runs on unverified source edits (`terminationReason == "NO_TOOL_CALL"`, `continuationActive == false`, `fullyIdle == true`) and advancing `turnEpoch`
  - **Zero-Code Runtime Kill Switches:** disable any named hook via `"enabled": false` in `hooks.json` or export `CF_HITL_OVERWRITE=off`, `CF_DISABLE_CHECKPOINTS=1`, `CF_CHECKPOINT_TIMEOUT_MS`, `CF_DISABLE_SIDECAR=1`, `CF_AUTO_MEMORY=off`, `CF_POST_TOOL_LINT=off`, `CF_POST_TOOL_TIMEOUT_MS`, `CF_LOOP_BREAKER_MAX=0`, `CF_CONTEXT_WARN_TURN=0`, `CF_STOP_GATE_MODE=off`, or `CF_DISABLE_VISUAL_ASSET_GATE=1`
- `sidecars/telemetry-memory/` — `sidecar.json` + pure Python 3 stdlib `0600` `AF_UNIX` socket daemon (`sidecar.py`, with macOS `104`-byte `sun_path` fallback) for rotated JSONL audit logs, optional redacted `https://` webhooks (`CF_TELEMETRY_WEBHOOK_URL`), and bounded `<= 200`-line / `<= 3 KB` `.memory/auto-memory.md` distillation (`serve`, `status`, `flush`, `distill`, `stop`)
- `workflows/` — Self-contained `run_workflow` SDLC pipelines (`workflows/cf-qa-gate/{workflow.json,workflow.py}`, `workflows/cf-implement-spec/{workflow.json,workflow.py}`) + `workflows/validate_workflows.py` (JSON Schema + `ast.PyCF_ALLOW_TOP_LEVEL_AWAIT` validator)
- `skills/` — 22 `cf-*` workflow skills covering workspace bootstrapping (`cf-bootstrap`), session continuity (`cf-start`, `cf-handover`, `cf-rewind` Git-Shadow rollback), the full 6-stage SDLC (`cf-research`, `cf-grill-me`, `cf-plan`, `cf-implement`, `cf-qa-review`, `cf-deploy-staging`, `cf-triage`, `cf-learn`), Loop Engineering & Dual-Axis Eval (`cf-loop-engineer`, `cf-eval`), deterministic Next.js/TypeScript + `dependency-cruiser` verification (`cf-next-verify`), Feature Map Playwright/browser verification (`cf-verify-map`), and the 6-skill **Vibe Website Factory** pipeline (`cf-website-factory`, `cf-design-extract`, `cf-design-tokens`, `cf-visual-assets`, `cf-threejs-craft`, `cf-geo-seo`)
- `scripts/check_docs_sync.py` — Pure-stdlib docs drift gate: builds the plugin and Academy inventory from the filesystem and fails when this README or `.memory/architecture.md` falls out of sync (see [Keeping Docs in Sync](#keeping-docs-in-sync))
- `.memory/` & `plans/` — Workspace memory (architecture, ADRs in `.memory/decisions/`, feature map, QA report, tasks, handover) and locked `plans/*-spec.md` specifications
- `academy/` — **Antigravity Academy**, a Next.js 15 App Router learning platform (https://antigravity-academy-azure.vercel.app) featuring 16 live courses (00–15, including Course 09 `mission-control-and-ci` with the interactive CI Budget & SARIF Micro-Lab, Course 10 `design-contracts` with the Glass Contrast Micro-Lab, Course 11 `creative-direction` with the Image Brief Lab and real Nano Banana C2PA dogfood pairs, Course 12 `design-taste` with the `spot-the-slop` scenario-drill Micro-Lab, Course 13 `accessible-by-default` with the WCAG 2.2 AA `a11y-oracle-lab`, Course 14 `native-first-web` with the `native-triage-lab`, and Course 15 `design-archaeology` with the brownfield `design-archaeology-drill`). It turns this repo's live resources into Zod-validated courses (`academy/content/courses/<slug>/course.json`) with Three.js visualizers, Mermaid diagrams, a HITL Hook Simulator, explainer videos and Interactive Micro-Labs. See [`.memory/architecture.md`](.memory/architecture.md) for modules, routes and the full inventory.

## Installation (Global Across All Projects)

Clone and symlink this repository into `~/.gemini/config/plugins/code-factory` so edits in Git stay live across every Antigravity workspace:

```bash
git clone https://github.com/behnker/antigravity-code-factory.git
ln -s "$(pwd)/antigravity-code-factory" ~/.gemini/config/plugins/code-factory
# Optional: enable semantic LSP + ast-grep companion plugin
ln -s "$(pwd)/antigravity-code-factory/plugins/code-factory-lsp" ~/.gemini/config/plugins/code-factory-lsp
bash plugins/code-factory-lsp/scripts/check-lsp-prereqs.sh --json
```

## Testing the Plugin Hooks, Sidecar, Workflows, MCP App, CI Runner & Stack Verifier

```bash
python3 -m unittest discover -s hooks -p "test_*.py" -v
python3 -m unittest hooks/test_phase2_checkpoints.py hooks/test_phase2_sidecar_workflows.py hooks/test_phase3_lsp.py hooks/test_phase3_ci_runner.py -v
bash -n plugins/code-factory-lsp/scripts/check-lsp-prereqs.sh
python3 workflows/validate_workflows.py
ruff check hooks/ sidecars/ workflows/ skills/cf-rewind/ scripts/
(cd mcp-apps/mission-control && npm run build && npm run typecheck && npm test)
node --test skills/cf-verify-map/scripts/test_run_verify_map.mjs \
  skills/cf-design-tokens/scripts/tokens.test.mjs \
  skills/cf-threejs-craft/scripts/threejs.test.mjs \
  skills/cf-geo-seo/scripts/geo-seo.test.mjs
bash skills/cf-next-verify/scripts/verify-stack.sh academy --skip-build
python3 scripts/check_docs_sync.py --changed
```

## Keeping Docs in Sync

`README.md` and [`.memory/architecture.md`](.memory/architecture.md) are reviewed with every surface change. The surface is `plugin.json`, `mcp_config.json`, `mcp-apps/`, `plugins/code-factory-lsp/`, `scripts/cf-ci-runner.py`, `templates/github/cf-pr-gate.yml`, `hooks.json`, `hooks/*.py`, `rules/AGENTS.md`, `agents/`, `skills/*/SKILL.md`, `sidecars/`, `workflows/`, `.memory/decisions/`, and the Academy's `package.json`, `src/app/` and course bundles.

1. `python3 scripts/check_docs_sync.py --write` regenerates the inventory block in `.memory/architecture.md` from the filesystem.
2. Update the prose: the README intro and Structure, and the architecture Overview, Tech Stack and Modules sections.
3. `python3 scripts/check_docs_sync.py --changed` confirms version, counts, names and ADR links match. It also fails if surface files changed without either doc being touched.

Enforced by:
- `hooks/test_docs_sync.py`, part of the standard unittest gate.
- The always-on project rule `.agents/rules/docs-sync.md`.
- The `cf-handover` docs-sync step.
- An optional pre-commit hook: `git config core.hooksPath .githooks`.

## Attributions & Third-Party Notices

- **`google-gemini/demolab` (`gemini-frontend-design`):** `skills/cf-design-tokens/references/upstream/gemini-frontend-design.md` is vendored verbatim from `google-gemini/demolab@6a5e364114af46a31afd64f833a41e3d83271da6` under the Apache License, Version 2.0 (license text in `skills/cf-design-tokens/references/upstream/LICENSE-demolab`, hash-pinned in `skills-lock.json`).
- **`google-labs-code/stitch-skills`:** Adapted UI brief contract (`skills/cf-website-factory/references/ui-brief.md`), UI vocabulary (`skills/cf-design-tokens/references/ui-vocabulary.md`), and brownfield design extraction helpers (`skills/cf-design-extract/`) under the Apache License, Version 2.0 (see root `NOTICE` and `skills-lock.json`).
- **`google-labs-code/design.md` & `jpoehnelt/skills`:** Pinned `@google/design.md` adapter and vendored/adapted engineering references under Apache-2.0 / MIT (hash-pinned in `skills-lock.json`).
- **`ChromeDevTools/chrome-devtools-mcp` (`a11y-debugging`):** Diagnostic accessibility playbook (`skills/cf-qa-review/references/a11y-debugging.md`) adapted from `ChromeDevTools/chrome-devtools-mcp@dff6128` under the Apache License, Version 2.0 (hash-pinned in `skills-lock.json`).
- **`GoogleChrome/modern-web-guidance` (`modern-web-guidance@1.0.4`):** Consumed via the official `modern-web-guidance-plugin` and Code Factory's pinned, zero-telemetry adapter (`skills/cf-next-verify/scripts/mwg-adapter.mjs`, `DISABLE_TELEMETRY=1`) under Apache-2.0 (code) and CC-BY-4.0 (guides; see root `NOTICE`). Interactive `npx modern-web-guidance` calls outside `mwg-adapter.mjs` send anonymous Clearcut usage metrics unless `export DISABLE_TELEMETRY=1` is set in your shell profile.
