# ADR-0013: Interactive MCP App Mission Control, Companion `code-factory-lsp` Plugin, Budget-Capped `agy -p` CI Runner & Academy Course (`Phase 3`)

**Date:** 2026-12-06  
**Status:** Accepted  
**Related Spec:** [`plans/code-factory-v3-2-phase3-spec.md`](file:///Users/ralphb/Projects_Personal/Project_Antigravity/plans/code-factory-v3-2-phase3-spec.md)  
**Research Input:** [`.memory/research.md`](file:///Users/ralphb/Projects_Personal/Project_Antigravity/.memory/research.md) (§3.4, §5, §6 Phase 3)  
**Extends:** [`0008-git-shadow-checkpoints-sidecar-and-workflows.md`](file:///Users/ralphb/Projects_Personal/Project_Antigravity/.memory/decisions/0008-git-shadow-checkpoints-sidecar-and-workflows.md), [`0009-academy-explainer-videos-and-micro-labs.md`](file:///Users/ralphb/Projects_Personal/Project_Antigravity/.memory/decisions/0009-academy-explainer-videos-and-micro-labs.md)  
**Verified Platform Contracts:** [`mcp-app-development/SKILL.md`](file:///Users/ralphb/.gemini/antigravity/builtin/skills/mcp-app-development/SKILL.md), [`agy-customizations/docs/mcp_servers.md`](file:///Users/ralphb/.gemini/antigravity/builtin/skills/agy-customizations/docs/mcp_servers.md), [`agy-customizations/docs/plugins.md`](file:///Users/ralphb/.gemini/antigravity/builtin/skills/agy-customizations/docs/plugins.md), [`antigravity_guide/references/cli.md`](file:///Users/ralphb/.gemini/antigravity/builtin/skills/antigravity_guide/references/cli.md) + `https://antigravity.google/docs/{plugins,mcp,cli/reference}.md`

> [!WARNING]
> **ADR & Version Sequencing Notice:** ADR numbering is strictly chronological and collision-free (`0010` DESIGN.md, `0011` Visual Assets, `0012` Frontend Craft, `0013` Phase 3 Mission Control / LSP / CI Runner). Release version & Academy course numbering (`v3.2.0`/Course 09 if shipped first vs. `v3.5.0`/Course 12 if shipped after the three Design Track specs) is confirmed at the Stage 2 sign-off gate before Stage 3 execution.

---

## Context

`code-factory` `v3.1.0` ships a 7-hook, 5-event Python lifecycle engine, Git-Shadow checkpoints (`cf-rewind`), a `0600` `AF_UNIX` telemetry/auto-memory sidecar, and bundled `run_workflow` pipelines, yet leaves three Phase 3 capabilities from [`.memory/research.md`](file:///Users/ralphb/Projects_Personal/Project_Antigravity/.memory/research.md) unimplemented (closing the final 3 comparative gaps in `academy/src/data/harness-comparison.ts`):

1. **No Visual In-IDE / Desktop Control Plane:** Developers must invoke CLI commands or inspect `.memory/*.md` manually to see SDLC state, QA verdicts, Git-Shadow checkpoints, or sidecar audit health.
2. **No Semantic Code Intelligence (LSP) or Structural AST Search in App/CLI Loops:** Antigravity exposes LSP only inside the VS Code IDE surface; App and `agy` CLI loops still fall back to shell `grep`/`find`.
3. **No Budget-Capped Headless CI Gate or SARIF/JUnit Reporting:** Verified inspection of `agy -p` confirms Antigravity supports `-p`, `--output-format stream-json`, `--sandbox`, `--model`, and `--print-timeout`, but has **no** native `--max-turns`, `--max-budget-usd`, or `--json-schema` flags (and uses `--dangerously-skip-permissions`, not `--yolo`).

Primary-source verification of Antigravity's MCP App and plugin runtime also revealed five strict platform constraints:
- **MCP App CSP & Storage Isolation (`mcp-app-development/SKILL.md`):** UI resources (`ui://...`, MIME `text/html;profile=mcp-app`, `< 10 MiB`) load in an isolated iframe with default CSP `default-src 'none'` (zero external CDN fetches), ephemeral/unavailable browser storage (`localStorage`/`IndexedDB`), **no** `ui/resource-teardown` event, `<= 1 MiB` trajectory `CallToolResult` cap, and `<= 4` concurrent `visibility: ["app"]` calls. `global` views omit `message` and `updateModelContext` capabilities and reject `com.google.antigravity/toggle-aux-pane`.
- **Symlink & `${PLUGIN_ROOT}` / `PLUGIN_DATA` Rules (`plugins.md`, `mcp_servers.md`):** Antigravity expands `${PLUGIN_ROOT}` and `${PLUGIN_DATA}` in `mcp_config.json` `args`/`cwd`/`env` (never `${CLAUDE_PLUGIN_ROOT}` in native plugins), warns against duplicating reserved `${PLUGIN_ROOT}`/`${PLUGIN_DATA}` inside `env:`, and may leave `PLUGIN_DATA` unset when a plugin is manually symlinked at `~/.gemini/config/plugins/code-factory`.
- **Plugin MCP Variable Scoping:** Raw OS environment variables are ignored by plugin MCP servers unless declared under `mcpServers.<name>.variables`, and any server declaring user placeholders starts the plugin disabled until configured.
- **Root `skills/` Traceability & `check_docs_sync.py`:** `academy/tests/schemas-and-prompts.test.ts` enforces exact `20/20` traceability on `skills/cf-*/SKILL.md`, and `scripts/check_docs_sync.py` rejects any unindexed `cf-*` token in `README.md` or `.memory/architecture.md`.

---

## Decisions & Trade-Off Analysis

### 1. Isolated `mcp-apps/mission-control/` Single-File MCP App + Two-Phase Rewind Confirmation vs. Modifying `academy/package.json` or Inline Diff Payloads
- **Decision:** Package a dedicated Node 24 stdio MCP server and single-file HTML UI under `mcp-apps/mission-control/` with its own isolated `package.json` (`@modelcontextprotocol/sdk` [MIT], `@modelcontextprotocol/ext-apps` [Apache-2.0], `zod` [MIT]; devDeps `esbuild`, `typescript`, `vitest`) and committed pre-built `dist/{server.mjs,app.html}` so `ln -s` works with zero post-clone build steps. Register `open_mission_control` (`{}` empty-arg safe, `aux_pane` + `global` entrypoints, compact `<= 64 KiB` summary) and `visibility: ["app"]` tools (`mc_workspace_overview`, `mc_read_memory_doc`, `mc_checkpoints_list`, `mc_checkpoint_diff`, `mc_checkpoint_restore`, `mc_sidecar_status`, `mc_sidecar_distill`, `mc_open_workspace_file`). Require a single-use server-issued confirmation token (bound to workspace + checkpoint + SHA + 120s TTL) before invoking `rewind.py restore --apply` (`spawn(..., { shell: false })`). Resolve state paths using the same `$PLUGIN_DATA` -> `$ANTIGRAVITY_EXECUTABLE_DATA_DIR` -> `/tmp/code-factory-state-<uid>` fallback as `hooks/hook_state.py`, and declare zero `variables` in root `mcp_config.json` so base `code-factory` activates immediately.
- **Rejected Alternative:** Adding MCP packages to `academy/package.json` (pollutes the stateless Next.js web app and Vercel bundle), serving external CDN assets (blocked by default `default-src 'none'` CSP), returning raw `git diff` blobs in `open_mission_control` (exceeds `1 MiB` trajectory cap), or allowing one-click unconfirmed rollback (violates HITL safety).
- **Consequences:** `academy/package.json` stays at zero new dependencies; Mission Control renders identically in `aux_pane` and `global` surfaces with live host theme variables (`applyHostStyleVariables`) and strict symlink/path-traversal/secret-redaction guards. Trade-off: `dist/{server.mjs,app.html}` must be rebuilt via `npm run build` whenever `mcp-apps/mission-control/src/` changes (verified by a bundle-freshness & size test).

### 2. Separate Opt-In `plugins/code-factory-lsp/` Plugin with Scoped `variables` & Zero-Auto-Install Doctor Script vs. Bundling Binaries into Root `code-factory`
- **Decision:** Ship `plugins/code-factory-lsp/` (`plugin.json`, `mcp_config.json`, `skills/cf-code-intel/SKILL.md`, `scripts/check-lsp-prereqs.sh`, `README.md`) as a self-contained opt-in companion plugin. Scope `WORKSPACE_ROOT` cleanly inside `mcpServers.<name>.variables` (avoiding top-level `variables` or duplicated `${PLUGIN_ROOT}` in `env`), disable secondary language servers by default until toggled, and inspect host binaries (`vtsls`, `pyright-langserver`, `gopls`, `ast-grep`/`sg`, `mcp-language-server`, `uv`/`uvx`) via pure-POSIX read-only `check-lsp-prereqs.sh` without auto-installing anything.
- **Rejected Alternative:** Adding `mcp-language-server` / `ast-grep` to root `mcp_config.json` (forces non-stdlib Go/Rust/Python binary dependencies onto base `code-factory` users and turns base `code-factory` disabled at install due to `variables` prompts) or putting `cf-code-intel` inside root `skills/` (forces LSP prompt tokens into non-LSP workspaces and breaks base `20/20` root skill traceability).
- **Consequences:** Base `code-factory` retains its zero-external-binary posture and `20/20` root skills, while teams opting into `plugins/code-factory-lsp/` get compiler-backed definitions/references/diagnostics and structural AST search across App, CLI, and IDE.

### 3. Pure-Stdlib `scripts/cf-ci-runner.py` Wrapping `agy -p --output-format stream-json --sandbox` + Deterministic `--mock-stream` vs. Direct Unbounded `agy -p` or `--dangerously-skip-permissions`
- **Decision:** Implement `scripts/cf-ci-runner.py` in pure Python 3 stdlib wrapping `agy -p <prompt> --output-format stream-json --sandbox [--model <model>]` (`shell=False`, never `--dangerously-skip-permissions`). Parse streaming NDJSON `init`, `step_update`, and `result` events in real time to enforce client-side circuit breakers (`--max-turns`, `--max-seconds`, `--max-budget-usd` via a documented per-model token pricing table including `cache_read_tokens` and `thinking_tokens`), validate final JSON verdicts strictly (`SHIP` / `BLOCK` + structured defects, failing closed with exit `2` on malformed output), emit **JUnit XML** and **SARIF 2.1.0** reports with secret redaction, and support `--dry-run` and `--mock-stream` for deterministic offline tests. Pair with a read-only GitHub Actions template (`templates/github/cf-pr-gate.yml`).
- **Rejected Alternative:** Invoking `agy -p` directly in CI (lacks `--max-turns` and `--max-budget-usd` flags, risking runaway token spend), enabling `--dangerously-skip-permissions` (weakens sandbox/permission boundaries on untrusted PRs), or pulling third-party PyPI SDKs (violates zero-PyPI-dependency plugin posture).
- **Consequences:** Unattended PR gates enforce deterministic cost/time/step ceilings, produce native GitHub Code Scanning SARIF annotations and JUnit summaries, and achieve 100% deterministic CI unit testing without live LLM keys. Trade-off: USD pricing depends on a versioned static table (`--pricing-json` override supported) and turns/costs are bounded on the client wrapper around `agy -p` stream events.

### 4. Lockstep `v3.2.0` Academy Sync (`Course 09` + `ci-budget-sarif` Lab + Resource Categories) with Zero New `academy/` Dependencies
- **Decision:** Bump root `plugin.json` to `"3.2.0"`, update `rules/AGENTS.md` within `<= 10,240` bytes, extend `scripts/check_docs_sync.py` to recognize `mcp-apps/`, `plugins/code-factory-lsp/`, `scripts/cf-ci-runner.py`, and companion tokens (`cf-code-intel`, `cf-ci-runner`) without altering the `20` root skills count, add `"mcp-app"`, `"companion-plugin"`, and `"ci-runner"` resource categories to `academy/scripts/sync-resources.ts` + `schemas.ts` + `RepoResourceExplorer.tsx`, update `harness-comparison.ts` & `four-domain-cases.ts`, and ship **Course 09 (`mission-control-and-ci`)** with studio illustration, `24s` `720p` H.264 `+faststart` explainer video, custom SVG emblem in `CourseEmblem.tsx`, and a deterministic `ci-budget-sarif` micro-lab in `micro-lab-engine.ts` + `InteractiveMicroLab.tsx`.
- **Rejected Alternative:** Deferring Academy updates or adding new UI/chart libraries to `academy/package.json`.
- **Consequences:** Academy stays 100% stateless (`localStorage` + Zod), `0` new npm packages, `0` High/Critical CVEs, `20/20` root skill traceability + companion prompt coverage, and `10/10` playable video courses.

---

## Verification & Rollback Summary

- **Verification Oracles:**
  - `cd mcp-apps/mission-control && npm ci && npm run build && npm run typecheck && npm test && npm audit --audit-level=high`
  - `python3 -m unittest discover -s hooks -p "test_*.py" -v` (existing Phase 1/2 suites + new `test_phase3_lsp.py`, `test_phase3_ci_runner.py`, and updated `test_docs_sync.py`)
  - `ruff check hooks/ sidecars/ workflows/ skills/cf-rewind/ scripts/` + `bash -n plugins/code-factory-lsp/scripts/check-lsp-prereqs.sh` + `wc -c rules/AGENTS.md <= 10240`
  - `python3 scripts/check_docs_sync.py --changed` + `python3 workflows/validate_workflows.py`
  - `node --test skills/cf-*/scripts/*.test.mjs skills/cf-verify-map/scripts/test_run_verify_map.mjs`
  - `cd academy && pnpm run sync:resources && bash ../skills/cf-next-verify/scripts/verify-stack.sh . --coverage` + `pnpm audit --audit-level=high` + `pnpm run verify:map` (`10/10` courses across `375px`, `768px`, `1440px`)
  - Decoupled Stage 4 `cf-reviewer` Dual-Axis Eval (`cf-eval`) + `browser` live 3-viewport audit -> `.memory/qa-report.md` (`SHIP`).
- **Rollback:**
  - **Runtime:** Remove/disable `mission-control` in `mcp_config.json` or toggle `code-factory-lsp` disabled in `~/.gemini/config/config.json`; omit `templates/github/cf-pr-gate.yml` workflow trigger.
  - **Git:** `git revert <commit-sha>` cleanly reverts all Phase 3 additions with zero DB migrations and zero `academy/` dependency changes, then re-run `cd academy && pnpm run sync:resources`.
