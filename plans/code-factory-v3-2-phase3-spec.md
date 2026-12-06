# Feature Spec: Enterprise Code Factory v3.2.0 — Phase 3: Interactive MCP App Mission Control, Companion `code-factory-lsp` Plugin, Budget-Capped `agy -p` Headless CI Runner & Academy Course 09 Sync

**Status:** Locked — Approved for Stage 3 Execution  
**Date:** 2026-12-06  
**Research Input:** [`.memory/research.md`](file:///Users/ralphb/Projects_Personal/Project_Antigravity/.memory/research.md) (§3.4, §4, §5, §6 Phase 3)  
**Prior Phase Specs & ADRs:** [`plans/code-factory-v3-1-phase2-spec.md`](file:///Users/ralphb/Projects_Personal/Project_Antigravity/plans/code-factory-v3-1-phase2-spec.md), [`0008-git-shadow-checkpoints-sidecar-and-workflows.md`](file:///Users/ralphb/Projects_Personal/Project_Antigravity/.memory/decisions/0008-git-shadow-checkpoints-sidecar-and-workflows.md), [`0009-academy-explainer-videos-and-micro-labs.md`](file:///Users/ralphb/Projects_Personal/Project_Antigravity/.memory/decisions/0009-academy-explainer-videos-and-micro-labs.md)  
**Related ADR:** [`0013-mission-control-mcp-app-lsp-and-ci-runner.md`](file:///Users/ralphb/Projects_Personal/Project_Antigravity/.memory/decisions/0013-mission-control-mcp-app-lsp-and-ci-runner.md)  
**Primary Platform Contracts Verified:**  
- [`mcp-app-development/SKILL.md`](file:///Users/ralphb/.gemini/antigravity/builtin/skills/mcp-app-development/SKILL.md) (all 280 lines)  
- [`agy-customizations/docs/mcp_servers.md`](file:///Users/ralphb/.gemini/antigravity/builtin/skills/agy-customizations/docs/mcp_servers.md)  
- [`agy-customizations/docs/plugins.md`](file:///Users/ralphb/.gemini/antigravity/builtin/skills/agy-customizations/docs/plugins.md)  
- [`antigravity_guide/references/cli.md`](file:///Users/ralphb/.gemini/antigravity/builtin/skills/antigravity_guide/references/cli.md) + live `https://antigravity.google/docs/{plugins,mcp,cli/reference}.md`

> [!WARNING]
> **Baseline & Roadmap Sequencing Caveat (Resolve at §7 Sign-Off):**  
> ADR numbering is now collision-free (`ADR-0010` DESIGN.md, `ADR-0011` Visual Assets, `ADR-0012` Frontend Craft, `ADR-0013` Phase 3 Mission Control / LSP / CI Runner). Because [`scripts/check_docs_sync.py`](file:///Users/ralphb/Projects_Personal/Project_Antigravity/scripts/check_docs_sync.py) scans every `*.md` in `.memory/decisions/` and `academy/` enforces contiguous course numbers, the Senior Engineer must explicitly confirm before Stage 3 whether:
> - **Option A (Ship Phase 3 first as `v3.2.0` / ADR-0013 / Course 09):** Proceed with this spec now and bump the three unimplemented Design Track drafts (`design-md` → `v3.3.0` / Course 10, `visual-assets` → `v3.4.0` / Course 11, `frontend-craft` → `v3.5.0` / Course 12); **or**
> - **Option B (Ship Design Track first):** Keep `design-md` (`v3.2.0` / Course 09) → `visual-assets` (`v3.3.0` / Course 10) → `frontend-craft` (`v3.4.0` / Course 11), and renumber this Phase 3 spec to `v3.5.0` / ADR-0013 / Course 12 before locking.

---

## 1. Overview, Goals, Explicit Non-Goals & Dependency Audit Boundary

### Problem Statement
`code-factory` `v3.1.0` delivers 7 lifecycle hooks across 5 events, Git-Shadow checkpoints (`cf-rewind`), a `0600` `AF_UNIX` sidecar, bundled `run_workflow` pipelines, and a 9-course Academy (`185/185` passing tests), leaving the three Phase 3 harness pillars from [`.memory/research.md`](file:///Users/ralphb/Projects_Personal/Project_Antigravity/.memory/research.md) and [`academy/src/data/harness-comparison.ts`](file:///Users/ralphb/Projects_Personal/Project_Antigravity/academy/src/data/harness-comparison.ts) open:
1. **No In-App Control Plane (Pillar 1):** Developers inspect `.memory/` files, `cf-rewind` snapshots, QA verdicts, and sidecar telemetry through manual CLI calls instead of a native Antigravity MCP App side-pane / global view.
2. **No Semantic LSP / Structural AST Tools Outside IDE (Pillar 2):** Antigravity App and `agy` CLI loops lack compiler-backed `goToDefinition`, `findReferences`, diagnostics, and AST structural queries (`ast-grep`) without coupling native binaries into base `code-factory`.
3. **No Cost/Turn-Bounded Headless CI Runner (Pillar 3):** `agy -p --output-format stream-json --sandbox` provides NDJSON telemetry but lacks native `--max-turns`, `--max-budget-usd`, strict verdict JSON validation, and JUnit / SARIF 2.1.0 output for GitHub Actions PR gates.
4. **Academy Sync & Final Harness Gaps (Pillar 4):** `academy/` needs lockstep `v3.2.0` ingestion of MCP App, companion plugin, and CI runner artifacts, closure of the remaining harness comparison gaps, and a playable Course 09 (`mission-control-and-ci`) with a hands-on CI budget & SARIF micro-lab.

### Goals
1. **Pillar 1 — Interactive MCP App Mission Control (`mcp-apps/mission-control/` + root `mcp_config.json`):**
   - Expose stdio MCP server `mission-control` (namespaced `code-factory_mission-control` by Antigravity) inside root `mcp_config.json` using `${PLUGIN_ROOT}` and zero user `variables` so base `code-factory` starts active with zero prompts.
   - Serve self-contained single-file HTML `ui://mission-control/app.html` (`MIME`: `text/html;profile=mcp-app`, strict `default-src 'none'` CSP with zero external CDN scripts/styles, `< 10 MiB` hard cap, target `< 500 KiB`).
   - Declare both `aux_pane` (`title: "Mission Control"`) and `global` (`title: "Mission Control"`) entrypoints under `com.google.antigravity/ui` on `open_mission_control` (accepting `{}` empty input).
   - Provide `visibility: ["app"]` tools for live `.memory/` & `feature-map.md` inspection, `cf-rewind` checkpoint listing/diff/dry-run/two-phase-confirmed restore (`spawn` with `shell: false`), `telemetry-memory` sidecar status / redacted audit feed / `auto-memory.md` budget meter, and `com.google.antigravity/toggle-aux-pane` file opening.
2. **Pillar 2 — Opt-In Companion Plugin `code-factory-lsp` (`plugins/code-factory-lsp/`):**
   - Package a standalone opt-in plugin (`plugin.json`, `mcp_config.json`, `skills/cf-code-intel/SKILL.md`, `scripts/check-lsp-prereqs.sh`, `README.md`) symlinkable independently to `~/.gemini/config/plugins/code-factory-lsp`.
   - Scope `WORKSPACE_ROOT` cleanly inside `mcpServers.<server>.variables` (never relying on raw OS env vars or top-level `variables`).
   - Ship read-only, zero-auto-install `check-lsp-prereqs.sh` reporting binary readiness and pinned install commands.
3. **Pillar 3 — Budget-Capped Headless CI Runner (`scripts/cf-ci-runner.py` + `templates/github/cf-pr-gate.yml`):**
   - Pure Python 3 stdlib wrapper around `agy -p --output-format stream-json --sandbox` enforcing client-side circuit breakers (`--max-turns`, `--max-seconds`, `--max-budget-usd` via deterministic pricing table), strict JSON verdict validation (`SHIP` / `BLOCK`), secret redaction, `--dry-run`, offline `--mock-stream` replay, **JUnit XML**, and **SARIF 2.1.0** report generation.
   - Ship least-privilege read-only GitHub Actions PR gate workflow template (`templates/github/cf-pr-gate.yml`).
4. **Pillar 4 — Lockstep `v3.2.0` & Stateless Antigravity Academy Sync (`academy/`):**
   - Bump `plugin.json` to `3.2.0`; keep `rules/AGENTS.md <= 10,240` bytes (`<= 10 KB`); keep `academy/` 100% stateless with **zero new npm dependencies** in `academy/package.json`.
   - Extend `sync-resources.ts`, `schemas.ts`, `repository.ts`, `RepoResourceExplorer.tsx`, and `scripts/check_docs_sync.py` to index `mcp-app`, `companion-plugin`, and `ci-runner` artifacts while preserving `20/20` root `skills/` traceability.
   - Publish **Course 09 (`mission-control-and-ci`)** with full ELI5+Pro curriculum, Mermaid diagrams, Prompt Vault cards, Course 09 SVG emblem (`CourseEmblem.tsx`), studio illustration + `24s` `720p` H.264 `+faststart` explainer video, and the interactive `ci-budget-sarif` micro-lab (`micro-lab-engine.ts` + `InteractiveMicroLab.tsx`).
   - Update `harness-comparison.ts` (closing final 3 gaps), `four-domain-cases.ts`, `README.md`, `.memory/architecture.md`, and `.memory/feature-map.md` (`10` courses).

### Explicit Non-Goals
- **Zero New Dependencies in `academy/` or Python Core:** `academy/package.json` and `academy/pnpm-lock.yaml` MUST remain untouched; `hooks/`, `sidecars/`, `workflows/`, and `scripts/cf-ci-runner.py` MUST remain pure Python 3 stdlib (zero PyPI dependencies).
- **Zero Auto-Installation or Network Downloads in Doctor/Hook Scripts:** `check-lsp-prereqs.sh` MUST only inspect `PATH` and print pinned install instructions; it MUST never run `npm install`, `go install`, `pipx`, or `brew` automatically.
- **Zero Auth / DB / Server Execution in `academy/`:** `academy/` stays strictly static/stateless (`localStorage` + Zod).
- **Zero Auto-Merge or HITL Bypass in CI:** `cf-pr-gate.yml` runs strictly read-only PR checks (`contents: read`) and never uses `--dangerously-skip-permissions` or auto-merges PRs.
- **No Unvalidated Raw Diffs in Conversation Trajectory:** Heavy `git diff` payloads MUST flow strictly through `visibility: ["app"]` tools, never bloating `open_mission_control`'s `1 MiB` trajectory result.

### Dependency & License Audit Boundary (`AGENTS.md` §3.4)
| Scope | Packages / Tools | License | Isolation & Audit Gate |
| :--- | :--- | :--- | :--- |
| **`mcp-apps/mission-control/package.json`** *(strictly isolated)* | Runtime: `@modelcontextprotocol/sdk` (`^1.x`), `@modelcontextprotocol/ext-apps` (`^1.x` or `^2.x` matched to SDK peerDeps), `zod` (`^3.25` or `^4.x` per SDK peerDeps)<br>Dev: `esbuild`, `typescript`, `vitest` | **MIT** (`sdk`, `zod`, `esbuild`, `vitest`) & **Apache-2.0** (`ext-apps`, `typescript`) — 100% permissive | Dedicated `mcp-apps/mission-control/package-lock.json`; `npm audit --audit-level=high` (`0` High/Critical CVEs) in Task 0; pre-bundled `dist/{server.mjs,app.html}` committed; `node_modules/` gitignored and never imported by `academy/`. |
| **`plugins/code-factory-lsp/`** *(optional host binaries)* | `isaacphi/mcp-language-server`, `ast-grep/ast-grep-mcp`, `vtsls`, `pyright`, `gopls`, `ast-grep` (`sg`) | **BSD-3-Clause** (`mcp-language-server`, `gopls`) & **MIT** (`ast-grep`, `vtsls`, `pyright`) | Zero binaries committed; zero bundled `node_modules`; host-installed only when the user opts in and reviewed via `check-lsp-prereqs.sh`. |
| **`scripts/cf-ci-runner.py`** | Python 3.10+ stdlib only (`subprocess`, `selectors`, `json`, `re`, `xml.etree.ElementTree`, `pathlib`, `argparse`) | **PSF** (stdlib) | Zero PyPI dependencies; validated by `ruff` and `unittest`. |
| **`academy/package.json`** | Existing stack only (Next.js 15, React 19, Tailwind v4, Zod 4, Three.js, Mermaid, Lucide) | MIT / ISC | **Zero changes** (`pnpm audit --audit-level=high` = `0`). |

---

## 2. System Architecture, Verified Platform Contracts & Diagrams

### 2.1 Primary-Source Platform Contracts & Caveats (Verified)

1. **`${PLUGIN_ROOT}` vs `${CLAUDE_PLUGIN_ROOT}` and Symlinked `PLUGIN_DATA` Resolution (`mcp-app-development/SKILL.md`, `plugins.md`, `hooks.md`):**
   - Native Antigravity plugins resolve **`${PLUGIN_ROOT}`** and **`${PLUGIN_DATA}`** inside `mcp_config.json` `args`, `cwd`, and custom `env` (`${CLAUDE_PLUGIN_ROOT}` is only rewritten when importing Claude Code plugins via `agy plugin import claude`).
   - `antigravity.google/docs/plugins.md` specifies: do **not** duplicate reserved `${PLUGIN_ROOT}` or `${PLUGIN_DATA}` inside `env:` (`agy plugin validate --strict` flags redundant reserved vars), because Antigravity exports `PLUGIN_ROOT` automatically.
   - **Symlink Caveat:** `hooks.md` guarantees `PLUGIN_DATA` for *installed* plugins, whereas a manually symlinked repo at `~/.gemini/config/plugins/code-factory` may start with `PLUGIN_DATA` unset or pointing elsewhere relative to `sidecar.py`'s `ANTIGRAVITY_EXECUTABLE_DATA_DIR`.
   - **Design Mitigation:** Root `mcp_config.json` launches `["${PLUGIN_ROOT}/mcp-apps/mission-control/dist/server.mjs"]` with `cwd: "${PLUGIN_ROOT}"` and **no** `--data_dir=${PLUGIN_DATA}` arg and **no** user `variables`. Inside `server.ts` / `state-reader.ts`, the server resolves `PLUGIN_ROOT` via `process.env.PLUGIN_ROOT` fallback to `fs.realpathSync(fileURLToPath(import.meta.url))` (symlink-safe!) and resolves the Code Factory state root identically to [`hooks/hook_state.py`](file:///Users/ralphb/Projects_Personal/Project_Antigravity/hooks/hook_state.py):
     `process.env.PLUGIN_DATA` → `process.env.ANTIGRAVITY_EXECUTABLE_DATA_DIR` → `${os.tmpdir()}/code-factory-state-${uid}` (rejecting symlinks and non-`0700` dirs).

2. **Companion Plugin `mcp_config.json` Variables & Disabled Behavior (`plugins.md`, `mcp_servers.md`):**
   - Plugin MCP servers ignore raw shell/OS env vars (`$WORKSPACE`) unless declared under `mcpServers.<server>.variables` (never at root `mcp_config.json`).
   - Any plugin server declaring user-supplied `${VAR}` placeholders starts disabled until the user fills in those values. Keeping `code-factory-lsp` in its own directory (`plugins/code-factory-lsp/`) prevents base `code-factory` from becoming disabled on install, while giving `code-factory-lsp` clean `mcpServers.<name>.variables` schema validation (`agy plugin validate --strict`).

3. **MCP App Iframe Runtime, CSP, Size Limits & Surface Variance (`mcp-app-development/SKILL.md`):**
   - UI resource URI `ui://mission-control/app.html` MUST return MIME `text/html;profile=mcp-app` (`RESOURCE_MIME_TYPE`), non-empty text `< 10 MiB` (target `< 500 KiB`), and server capability `resources`.
   - Default CSP is `default-src 'none'` (allows inline scripts/styles and `data:`/`blob:` media; blocks external CDN scripts, styles, `fetch`, XHR, WebSockets, frames, forms). The single-file bundle MUST inline all JS/CSS and emit zero external requests; `_meta.ui.csp` declares empty domain arrays (`connectDomains: []`, `resourceDomains: []`, `frameDomains: []`, `baseUriDomains: []`).
   - Browser storage (`localStorage`, `IndexedDB`, cookies) is unavailable/ephemeral across iframe origins, and Antigravity **never** sends `ui/resource-teardown`. All mutations (confirmations, distill notes, rewind apply) execute eagerly through `app.callServerTool()` (`<= 4` concurrent calls in flight).
   - Trajectory `CallToolResult` is capped at **`1 MiB`**. `open_mission_control` returns a compact summary (`<= 64 KiB`); large diffs, `.memory/*.md` documents, and audit log slices load strictly via `visibility: ["app"]` tools.
   - Surface differences: `global` view has **no conversation**, so `app.getHostCapabilities()` omits `message` and `updateModelContext`, and `com.google.antigravity/toggle-aux-pane` returns `{"isError": true}` (`-32601` on non-Antigravity hosts). UI controls MUST inspect `app.getHostCapabilities()` and catch `-32601`.
   - Theme tokens: Apply `applyDocumentTheme` and `applyHostStyleVariables` after `app.connect()` AND inside `app.onhostcontextchanged`, with CSS fallbacks on every `--color-*` / `--font-sans` variable.

4. **Headless `agy -p` Exact CLI Flags & Stream Format (`cli.md` + `antigravity.google/docs/cli/reference.md`):**
   - Verified flags: `-p` / `--print <prompt>`, `--output-format stream-json`, `--sandbox`, `--model <slug>`, `--print-timeout <duration>`.
   - **Verified Absences:** `agy` does **not** expose `--max-turns`, `--max-budget-usd`, `--json-schema`, or `--yolo` (unattended permission skip is `--dangerously-skip-permissions`, which `cf-ci-runner.py` explicitly forbids).
   - `stream-json` emits NDJSON lines: `init` (`conversation_id`, `init`), `step_update` (`step_index`, `state`, `step_type`, `text_delta` / tool events), and `result` (`status`, `response`, `usage: { input_tokens, output_tokens, thinking_tokens, cache_read_tokens, total_tokens }`).

5. **`scripts/check_docs_sync.py` & `20/20` Root Skill Traceability Guard:**
   - Placing `cf-code-intel/SKILL.md` under `plugins/code-factory-lsp/skills/` keeps base `skills/` at `20` skills so `20/20` traceability remains exact for base `code-factory`.
   - [`scripts/check_docs_sync.py`](file:///Users/ralphb/Projects_Personal/Project_Antigravity/scripts/check_docs_sync.py) checks `CF_TOKEN_RE` against `known_cf` in `README.md` and `.memory/architecture.md`; Task 0/Partition 4 updates `scripts/check_docs_sync.py` so `plugins/code-factory-lsp/`, `mcp-apps/`, `scripts/cf-ci-runner.py`, and `templates/github/cf-pr-gate.yml` are properly inventoried and `cf-code-intel` / `cf-ci-runner` are recognized without inflating base skill counts.

### 2.2 Component Architecture (All 4 Pillars)

```mermaid
flowchart TB
    subgraph Pillar1["Pillar 1: Root Plugin + Mission Control MCP App"]
        PJ["plugin.json (v3.2.0)"]
        MCFG["mcp_config.json (PLUGIN_ROOT, 0 variables)"]
        SRV["mcp-apps/mission-control/dist/server.mjs"]
        UI["ui://mission-control/app.html (Single-File CSP Bundle)"]
        REW["skills/cf-rewind/scripts/rewind.py (spawn shell:false)"]
        SID["sidecars/telemetry-memory/sidecar.py + 0600 AF_UNIX"]
        MEM[".memory/*.md + $PLUGIN_DATA State"]
    end

    subgraph Pillar2["Pillar 2: Companion Plugin code-factory-lsp"]
        LPJ["plugins/code-factory-lsp/plugin.json"]
        LMC["plugins/code-factory-lsp/mcp_config.json (scoped variables)"]
        LSK["skills/cf-code-intel/SKILL.md"]
        LSH["scripts/check-lsp-prereqs.sh (read-only doctor)"]
        HOST["Host Binaries: mcp-language-server + ast-grep + vtsls/pyright/gopls"]
    end

    subgraph Pillar3["Pillar 3: Budget-Capped Headless CI Runner"]
        CIR["scripts/cf-ci-runner.py (stdlib NDJSON + Circuit Breakers)"]
        AGY["agy -p --output-format stream-json --sandbox"]
        GHA["templates/github/cf-pr-gate.yml (contents:read PR Gate)"]
        REP["SARIF 2.1.0 + JUnit XML + Strict Verdict JSON"]
    end

    subgraph Pillar4["Pillar 4: Stateless Antigravity Academy Sync"]
        SYNC["academy/scripts/sync-resources.ts"]
        MAN["generated-repo-manifest.json + generated-plugin-version.ts"]
        C09["Course 09: mission-control-and-ci + Explainer MP4"]
        LAB["InteractiveMicroLab: ci-budget-sarif + micro-lab-engine.ts"]
    end

    MCFG --> SRV
    SRV -->|"text/html;profile=mcp-app"| UI
    SRV -->|"spawn shell:false"| REW
    SRV -->|"spawn / AF_UNIX"| SID
    SRV -->|"read-only + symlink checks"| MEM
    LMC --> HOST
    LSH -.->|"checks PATH only"| HOST
    GHA --> CIR -->|"Popen shell:false"| AGY
    CIR --> REP
    Pillar1 & Pillar2 & Pillar3 --> SYNC --> MAN --> C09 & LAB
```

### 2.3 Sequence Diagrams

#### Pillar 1: MCP App Mission Control Launch, App-Only Inspection & Two-Phase Safe Rewind

```mermaid
sequenceDiagram
    participant Host as Antigravity Host (aux_pane or global)
    participant UI as Mission Control Iframe (ExtApps SDK)
    participant MCP as mission-control server.mjs
    participant State as $PLUGIN_DATA & .memory/
    participant Rewind as skills/cf-rewind/scripts/rewind.py

    Host->>MCP: tools/call open_mission_control({})
    MCP->>State: Read compact .memory/ + sidecar + top 10 checkpoints (<=64 KiB)
    MCP-->>Host: CallToolResult (content + structuredContent)
    Host->>MCP: resources/read ui://mission-control/app.html
    MCP-->>Host: Single-file HTML (text/html;profile=mcp-app)
    UI->>Host: app.connect() + applyHostStyleVariables()
    Host-->>UI: ontoolresult(structuredContent)

    opt User clicks Checkpoint -> Preview Diff & Dry-Run
        UI->>MCP: callServerTool("mc_checkpoint_diff", { id })
        MCP->>Rewind: spawn(python3, [rewind.py, diff, --id, --json], shell:false)
        Rewind-->>MCP: Diff output (<=900 KiB capped & redacted)
        MCP-->>UI: Diff + dry-run plan
        UI->>MCP: callServerTool("mc_checkpoint_restore", { id, apply: false })
        MCP->>Rewind: spawn(python3, [rewind.py, restore, --dry-run, --id, --json])
        Rewind-->>MCP: wouldRestoreFiles + untouchedFiles
        MCP-->>UI: confirmationToken (single-use, 120s TTL)
    end

    opt User explicitly confirms Apply Restore
        UI->>MCP: callServerTool("mc_checkpoint_restore", { id, apply: true, confirmationToken })
        MCP->>MCP: Verify single-use token matches (workspace, id, TTL)
        MCP->>Rewind: spawn(python3, [rewind.py, restore, --apply, --id, --json])
        Rewind-->>MCP: safetyCheckpointId + restoredFiles
        MCP-->>UI: Updated restore & checkpoint feed
    end
```

#### Pillars 2 & 3: Companion LSP Setup Check & Budget-Capped `agy -p` CI PR Gate

```mermaid
sequenceDiagram
    participant PR as GitHub Pull Request (contents:read)
    participant CI as scripts/cf-ci-runner.py
    participant AGY as agy -p --output-format stream-json --sandbox
    participant Docs as JUnit XML & SARIF 2.1.0

    PR->>CI: Launch with --max-turns 12 --max-seconds 300 --max-budget-usd 1.50
    CI->>AGY: Popen(["agy", "-p", prompt, "--output-format", "stream-json", "--sandbox"], shell=false)
    loop Streaming NDJSON Telemetry
        AGY-->>CI: init / step_update / usage delta
        CI->>CI: Accumulate turns, wall-clock seconds, USD cost
        alt Turns > max OR Seconds > max OR USD > max
            CI->>AGY: SIGTERM -> 2s grace -> SIGKILL
            CI-->>PR: Exit 3 (turns) / 4 (timeout) / 5 (budget) + partial SARIF/JUnit
        end
    end
    AGY-->>CI: result event (final JSON verdict + usage)
    CI->>CI: Validate strict verdict schema (SHIP | BLOCK) + redact secrets
    CI->>Docs: Write JUnit XML & SARIF 2.1.0 (2.1.0 schema)
    CI-->>PR: Exit 0 (SHIP) or Exit 1 (BLOCK) or Exit 2 (Malformed Verdict)
```

---

## 3. Exact Schemas, Protocol Contracts & File Specifications

### 3.1 Pillar 1 — Interactive MCP App Mission Control (`mcp-apps/mission-control/` + `mcp_config.json`)

#### 1. Root `mcp_config.json` (Repository Root)
```json
{
  "mcpServers": {
    "mission-control": {
      "command": "node",
      "args": ["${PLUGIN_ROOT}/mcp-apps/mission-control/dist/server.mjs"],
      "cwd": "${PLUGIN_ROOT}"
    }
  }
}
```
- **Contract Rules:**
  - Uses `${PLUGIN_ROOT}` only (`${CLAUDE_PLUGIN_ROOT}` forbidden here).
  - Omits `variables` completely so base `code-factory` never enters disabled state.
  - Omits redundant `PLUGIN_ROOT` / `PLUGIN_DATA` entries in `env` per `antigravity.google/docs/plugins.md`.
  - `server.mjs` resolves `pluginRoot = fs.realpathSync(process.env.PLUGIN_ROOT ?? path.resolve(fileURLToPath(import.meta.url), "../../.."))` so symlinked installations (`~/.gemini/config/plugins/code-factory`) always resolve the canonical plugin scripts (`skills/cf-rewind/scripts/rewind.py` and `sidecars/telemetry-memory/sidecar.py`).

#### 2. Package Layout (`mcp-apps/mission-control/`)
- `package.json`: `"name": "@code-factory/mission-control-mcp"`, `"version": "3.2.0"`, `"private": true`, `"type": "module"`, `"engines": { "node": ">=22.0.0" }`, scripts: `"build"`, `"typecheck"`, `"test"`.
- `src/workspace-guard.ts`:
  - `validateWorkspaceRoot(candidate?: string): string` — resolves `candidate || process.cwd()`, verifies directory exists and is not a symlink (or resolves canonical root safely while rejecting root filesystem `/` and non-existent paths), and enforces `isWithinRoot(root, targetPath)` rejecting `..`, symlinks, `.git/`, and `.env*` secrets.
  - `redactSecrets(text: string): string` — applies identical secret redaction patterns to [`hooks/hook_state.py`](file:///Users/ralphb/Projects_Personal/Project_Antigravity/hooks/hook_state.py) (`SECRET_REDACTION_PATTERNS`) plus ANSI stripping.
  - `boundByteResult(payload: unknown, maxBytes = 900_000)` — enforces hard ceiling strictly below Antigravity's `1 MiB` (`1_048_576` B) trajectory limit.
- `src/state-reader.ts`:
  - Resolves `PLUGIN_DATA` fallback chain (`PLUGIN_DATA` → `ANTIGRAVITY_EXECUTABLE_DATA_DIR` → `${os.tmpdir()}/code-factory-state-${uid}`), rejecting symlinks / non-`0700` dirs.
  - Parses `.memory/` markdown summaries (`handover.md`, `tasks.md`, `qa-report.md`, `feature-map.md`, `auto-memory.md`, `architecture.md`).
  - Spawns `python3` with `shell: false`, `timeout: 5000`, and `realpathSync`-validated script paths for `skills/cf-rewind/scripts/rewind.py` (`list`, `diff`, `restore`) and `sidecars/telemetry-memory/sidecar.py` (`status`, `flush`, `distill`), passing `--json` and strict validated flags (`^[0-9a-f]{7,40}$` SHAs, `^[A-Za-z0-9._-]{1,64}$` checkpoint IDs).
  - Reads bounded lines from `$PLUGIN_DATA/telemetry-audit.jsonl` (max 100 entries, redacted, newest-first).
- `src/server.ts`:
  - Registers UI resource `ui://mission-control/app.html` (`mimeType: RESOURCE_MIME_TYPE` = `"text/html;profile=mcp-app"`), `_meta: { ui: { prefersBorder: false, csp: { connectDomains: [], resourceDomains: [], frameDomains: [], baseUriDomains: [] } } }`.
  - Honors optional dev override env var `CF_MISSION_CONTROL_HTML` ONLY if it resolves inside `pluginRoot` and is a regular non-symlink `.html` file (`< 10 MiB`); otherwise reads `dist/app.html`.
  - **Model + App Entrypoint Tool:** `open_mission_control`
    - `_meta`:
      ```json
      {
        "ui": { "resourceUri": "ui://mission-control/app.html" },
        "com.google.antigravity/ui": {
          "entrypoints": [
            { "type": "aux_pane", "title": "Mission Control" },
            { "type": "global", "title": "Mission Control" }
          ]
        }
      }
      ```
    - `inputSchema` (every field optional so entrypoint `{}` calls succeed):
      `z.object({ workspacePath: z.string().max(400).optional(), tab: z.enum(["overview", "qa", "checkpoints", "telemetry"]).optional(), conversationId: z.string().max(128).optional() }).default({})`
    - Returns compact `content` (text summary `<= 2 KB` with zero secrets) and compact `structuredContent` (`<= 64 KiB`):
      - `pluginVersion: "3.2.0"`, `workspaceRoot`, `activeTab`, `sdlcSummary` (`stage`, `tasksDone`, `tasksPending`, `qaVerdict`, `featureCount`), `sidecarStatus` (`running`, `spoolCount`, `auditBytes`, `autoMemoryLines`, `autoMemoryBytes`), `checkpoints` (top 10 headers only, no diffs), `hostHints` (`requiresConfirmationForApply: true`).
  - **App-Only Tools (`_meta: { ui: { visibility: ["app"] } }`):**
    1. `mc_workspace_overview`: `{ workspacePath?: string, conversationId?: string }` → refreshed `.memory/` overview + `tasks.md` checkboxes + `feature-map.md` targets (`<= 128 KiB`).
    2. `mc_read_memory_doc`: `{ workspacePath?: string, doc: z.enum(["handover.md", "tasks.md", "qa-report.md", "feature-map.md", "auto-memory.md", "architecture.md"]) }` → allowlisted `.memory/<doc>` text (truncated at `256 KiB` with `truncated: boolean`, redacted).
    3. `mc_checkpoints_list`: `{ workspacePath?: string, conversationId?: string, limit?: number /* 1..50 default 20 */ }` → `rewind.py list --json`.
    4. `mc_checkpoint_diff`: `{ workspacePath?: string, id?: string, sha?: string, stat?: boolean }` → `rewind.py diff --json` (diff string capped at `512 KiB`, redacted).
    5. `mc_checkpoint_restore`: `{ workspacePath?: string, id?: string, sha?: string, apply?: boolean /* default false */, confirmationToken?: string }`
       - When `apply !== true`: runs `rewind.py restore --dry-run --json`, issues single-use `confirmationToken` (HMAC/UUID stored in server process memory with `120s` TTL, bound strictly to `workspaceRoot + targetSha + checkpointId`), and returns `wouldRestoreFiles`, `untouchedFiles`, `confirmationToken`, `expiresAt`.
       - When `apply === true`: **fails closed** unless `confirmationToken` matches an unexpired unused token for the exact `(workspaceRoot, checkpointId/targetSha)`! Consumes token, invokes `rewind.py restore --apply --json`, returns `safetyCheckpointId`, `restoredFiles`, `untouchedFiles`.
    6. `mc_sidecar_status`: `{ workspacePath?: string, auditLimit?: number /* 1..100 default 25 */ }` → `sidecar.py status --json` + redacted recent `telemetry-audit.jsonl` entries + `.memory/auto-memory.md` line/byte meter (`<= 200` lines / `<= 3072` B).
    7. `mc_sidecar_distill`: `{ workspacePath?: string, note: string /* min 1 max 240 */ }` → `sidecar.py distill --project-dir <ws> --note <redacted> --json`.
    8. `mc_open_workspace_file`: `{ workspacePath?: string, relativePath: string }` → validates `isWithinRoot(workspaceRoot, target)` (blocking `.env*` & `.git/`), returns canonical `fileUri` (`file://...`) for the UI to call `com.google.antigravity/toggle-aux-pane`.
- `src/ui/` (`index.html`, `app.ts`, `styles.css`, bundled cleanly into `dist/app.html`):
  - Uses `App`, `applyDocumentTheme`, `applyHostStyleVariables` from `@modelcontextprotocol/ext-apps` (registers `ontoolinput`, `ontoolresult`, `ontoolcancelled`, `onhostcontextchanged` **before** `await app.connect()`).
  - Applies `--color-*` and `--font-sans` CSS variables with safe light/dark fallbacks.
  - Capability gating: checks `app.getHostCapabilities()` on connect; hides/disables `Send Summary to Chat` (`capabilities.message`), `Attach QA Context` (`capabilities.updateModelContext`), and `Open File in Side Pane` when absent (`global` view) or `-32601` returned.
  - Strictly respects `<= 4` concurrent `app.callServerTool` calls (sequential queue/guard in UI client).
  - Explicit **Loading**, **Error** (with Retry), and **Empty** states across all 4 tabs (*SDLC Overview*, *QA & Feature Map*, *Git-Shadow Rewind*, *Sidecar & Auto-Memory*).

---

### 3.2 Pillar 2 — Companion Opt-In Plugin `code-factory-lsp` (`plugins/code-factory-lsp/`)

#### Directory Layout
```text
plugins/code-factory-lsp/
├── plugin.json                    # "disabled": false when symlinked; name: "code-factory-lsp"
├── mcp_config.json                # Scoped mcpServers.<name>.variables + pinned server defs
├── README.md                      # Opt-in install & binary prereqs guide
├── scripts/
│   └── check-lsp-prereqs.sh       # Pure POSIX/bash read-only binary & version doctor (--json)
└── skills/
    └── cf-code-intel/
        └── SKILL.md               # When/how to use LSP definitions, refs, diagnostics & ast-grep
```

#### `plugins/code-factory-lsp/plugin.json`
```json
{
  "name": "code-factory-lsp",
  "displayName": "Code Factory LSP & AST Intelligence",
  "version": "3.2.0",
  "description": "Opt-in semantic code intelligence companion plugin for Code Factory: compiler-backed LSP-over-MCP (mcp-language-server + vtsls/pyright/gopls) and structural AST search (ast-grep-mcp).",
  "author": {
    "name": "Ralph Behnke",
    "url": "https://github.com/behnker"
  },
  "homepage": "https://github.com/behnker/antigravity-code-factory",
  "repository": {
    "type": "git",
    "url": "https://github.com/behnker/antigravity-code-factory"
  }
}
```

#### `plugins/code-factory-lsp/mcp_config.json` (Verified `variables` Scoping)
- Scopes `variables` strictly inside each `mcpServers.<server>.variables` object (never top-level `variables`, never raw OS `$WORKSPACE` interpolation, never duplicated `${PLUGIN_ROOT}` in `env`).
- Primary TypeScript/JS LSP server (`lsp-typescript`, active once user supplies `WORKSPACE_ROOT`) + structural AST search (`ast-grep`) + secondary opt-in language servers (`lsp-python`, `lsp-go`) shipped with `"disabled": true` so users enable only the runtimes installed on their workstation:
```json
{
  "mcpServers": {
    "lsp-typescript": {
      "command": "mcp-language-server",
      "args": ["--workspace", "${WORKSPACE_ROOT}", "--lsp", "vtsls", "--", "--stdio"],
      "variables": {
        "WORKSPACE_ROOT": {
          "description": "Absolute path to the workspace root directory for TypeScript/JavaScript LSP indexing.",
          "required": true
        }
      }
    },
    "lsp-python": {
      "disabled": true,
      "command": "mcp-language-server",
      "args": ["--workspace", "${WORKSPACE_ROOT}", "--lsp", "pyright-langserver", "--", "--stdio"],
      "variables": {
        "WORKSPACE_ROOT": {
          "description": "Absolute path to the workspace root directory for Python LSP indexing.",
          "required": true
        }
      }
    },
    "lsp-go": {
      "disabled": true,
      "command": "mcp-language-server",
      "args": ["--workspace", "${WORKSPACE_ROOT}", "--lsp", "gopls"],
      "variables": {
        "WORKSPACE_ROOT": {
          "description": "Absolute path to the workspace root directory for Go LSP indexing.",
          "required": true
        }
      }
    },
    "ast-grep": {
      "command": "uvx",
      "args": ["--from", "git+https://github.com/ast-grep/ast-grep-mcp@main", "ast-grep-server"]
    }
  }
}
```
- **Pinned Recommendation Caveat:** Document in `plugins/code-factory-lsp/README.md` and `skills/cf-code-intel/SKILL.md` how teams in locked-down environments can pin `ast-grep-mcp` to an exact commit SHA and run `${PLUGIN_ROOT}/scripts/check-lsp-prereqs.sh --json` before enabling servers.

#### `plugins/code-factory-lsp/scripts/check-lsp-prereqs.sh`
- Flags: `--json`, `-h|--help`.
- Pure POSIX/Bash read-only inspection (`command -v` + safe `--version` check with no side effects; zero `npm i` / `pipx` / `go install` / `brew` mutations!).
- Checks 6 binaries: `mcp-language-server`, `vtsls`, `pyright-langserver`, `gopls`, `ast-grep` (or `sg`), `uvx`.
- JSON schema (`--json`):
  ```json
  {
    "ok": true,
    "readyServers": ["ast-grep"],
    "missingServers": ["lsp-typescript", "lsp-python", "lsp-go"],
    "binaries": [
      {
        "name": "mcp-language-server",
        "found": false,
        "path": "",
        "license": "BSD-3-Clause",
        "installHint": "go install github.com/isaacphi/mcp-language-server@v0.1.1"
      }
    ]
  }
  ```
- Exit codes: `0` when all checked or `--json` diagnostic completes cleanly (use `--strict` to exit `1` if zero LSP servers or `mcp-language-server` are available).

---

### 3.3 Pillar 3 — Budget-Capped Headless CI Runner (`scripts/cf-ci-runner.py` + `templates/github/cf-pr-gate.yml`)

#### CLI Contract (`scripts/cf-ci-runner.py`)
Pure Python 3 stdlib CLI:
```text
python3 scripts/cf-ci-runner.py \
  --prompt "..." | --prompt-file path \
  [--cwd .] \
  [--model gemini-2.5-flash] \
  [--max-turns 12] \
  [--max-seconds 300] \
  [--max-budget-usd 1.50] \
  [--pricing-json path/to/pricing.json] \
  [--junit reports/cf-junit.xml] \
  [--sarif reports/cf-sarif.json] \
  [--verdict-json reports/cf-verdict.json] \
  [--dry-run] \
  [--mock-stream tests/fixtures/sample-stream.ndjson]
```
- **Child Invocation Contract (`agy -p`):**
  - Exact argv: `["agy", "-p", prompt_text, "--output-format", "stream-json", "--sandbox", "--print-timeout", f"{max_seconds}s"]` + `["--model", model]` if specified.
  - Strictly `subprocess.Popen(argv, shell=False, cwd=validated_cwd, stdout=PIPE, stderr=PIPE, text=True)`.
  - **Hard Guard:** Never pass `--dangerously-skip-permissions`; reject prompts or flags attempting shell command injection.
- **Hard Circuit Breakers & Exit Codes:**
  | Exit Code | Constant | Trigger Condition |
  | :---: | :--- | :--- |
  | `0` | `EXIT_SHIP` | Final verdict parsed strictly as `"SHIP"` within all turn/time/USD caps |
  | `1` | `EXIT_BLOCK` | Final verdict parsed strictly as `"BLOCK"` within caps |
  | `2` | `EXIT_INVALID` | Invalid CLI args, unsafe path, or malformed/missing JSON verdict (fail closed!) |
  | `3` | `EXIT_MAX_TURNS` | Counted `step_update` turns > `--max-turns` (terminates `agy` child `SIGTERM` -> 2s -> `SIGKILL`) |
  | `4` | `EXIT_TIMEOUT` | Elapsed wall-clock seconds > `--max-seconds` (terminates `agy` child) |
  | `5` | `EXIT_MAX_BUDGET` | Cumulative estimated USD cost > `--max-budget-usd` (terminates `agy` child) |
  | `6` | `EXIT_PROCESS_ERR` | `agy` binary missing, non-zero crash without verdict, or broken stream |

- **Deterministic Token-to-USD Pricing Table (`DEFAULT_PRICING_USD_PER_1M`):**
  | Model Prefix | Input / 1M | Cache Read / 1M | Output / 1M | Thinking / 1M |
  | :--- | :---: | :---: | :---: | :---: |
  | `gemini-2.5-flash` / `gemini-3.8-flash` / `flash` | `$0.15` | `$0.0375` | `$0.60` | `$0.60` |
  | `gemini-2.5-pro` / `gemini-3.8-pro` / `gemini-4-neon` / `pro` | `$1.25` | `$0.3125` | `$10.00` | `$10.00` |
  | `default` *(fallback for unknown slugs)* | `$1.25` | `$0.3125` | `$10.00` | `$10.00` |
  - Cost formula (exact, deterministic):
    `uncached_input = max(0, input_tokens - cache_read_tokens)` (clamped if `cache_read_tokens` already excluded) or documented `input_tokens`, `cost_usd = (uncached_input * in_rate + cache_read_tokens * cache_rate + output_tokens * out_rate + thinking_tokens * think_rate) / 1_000_000`. Note: when `--pricing-json` is provided, validate schema `{ "<prefix>": { input, cacheRead, output, thinking } }` (`float >= 0`).

- **Strict Agent Verdict JSON Schema (Required inside final `result.response` JSON block or raw JSON):**
  ```json
  {
    "verdict": "SHIP" | "BLOCK",
    "summary": "string (1..1000 chars)",
    "defects": [
      {
        "id": "string (1..64 chars)",
        "ruleId": "string (e.g. CF-SEC-001)",
        "severity": "error" | "warning" | "note",
        "title": "string (1..160 chars)",
        "message": "string (1..1000 chars)",
        "file": "relative/posix/path.ts",
        "line": 42,
        "endLine": 45
      }
    ]
  }
  ```
  - **Fail-Closed Rule:** If `"SHIP"` is claimed while `defects` contains any `"severity": "error"` item, or if `response` is not valid JSON matching the schema, `cf-ci-runner.py` fails closed (exit `2` on malformed schema; downgrades/blocks with exit `1` if errors exist!).
  - All `summary`, `title`, and `message` fields pass through secret redaction (`SECRET_REDACTION_PATTERNS`) before writing JUnit, SARIF, or verdict JSON.

- **SARIF 2.1.0 Output Schema (`--sarif`):**
  - Compliant with `https://json.schemastore.org/sarif-2.1.0.json` (`version: "2.1.0"`, `$schema: "https://json.schemastore.org/sarif-2.1.0.json"`).
  - `runs[0].tool.driver`: `{ "name": "code-factory-ci-runner", "semanticVersion": "3.2.0", "rules": [...] }`.
  - Each defect maps to `runs[0].results[]` with `ruleId`, `level` (`"error"|"warning"|"note"`), `message.text`, and `locations[0].physicalLocation` (`artifactLocation.uri` normalized relative path rejecting `..` and leading `/`, plus optional `region: { startLine, endLine }`). On circuit breaker trips (exit `3`/`4`/`5`), emit an explicit error result (`CF-CI-BUDGET` / `CF-CI-TIMEOUT` / `CF-CI-TURNS`) so GitHub Code Scanning surfaces the failure cleanly.

- **JUnit XML Output Schema (`--junit`):**
  - Built strictly via `xml.etree.ElementTree` (automatic XML escaping, zero string interpolation).
  - `<testsuites>` → `<testsuite name="code-factory-ci-gate" tests="..." failures="..." errors="..." time="...">`:
    - Testcase `verdict-schema-and-status` (`<failure>` on `BLOCK` or exit `2`)
    - Testcase `circuit-breaker-turns-budget-time` (`<error>` on exit `3`/`4`/`5`)
    - One `<testcase>` per defect (with `<failure type="ruleId" message="...">`) or passing summary when `defects` is empty and `verdict == "SHIP"`.

- **GitHub Actions PR Gate Template (`templates/github/cf-pr-gate.yml`):**
  - `on: pull_request`, `permissions: { contents: read, security-events: write, pull-requests: read }`.
  - Runs `python3 scripts/cf-ci-runner.py --prompt-file .agents/pr-review-prompt.md --max-turns 12 --max-seconds 300 --max-budget-usd 1.50 --junit reports/cf-junit.xml --sarif reports/cf-sarif.json`.
  - Uses `if: always()` to upload `reports/cf-sarif.json` via `github/codeql-action/upload-sarif@v3` and `reports/cf-junit.xml` via `actions/upload-artifact@v4`. Never triggers on `pull_request_target`, never commits/pushes, never auto-merges.

---

### 3.4 Pillar 4 — Lockstep `v3.2.0`, `docs-sync` & Antigravity Academy Course 09 Contracts

1. **Root `plugin.json` & `rules/AGENTS.md`:**
   - `plugin.json`: `"version": "3.2.0"`, updated `description` mentioning Mission Control MCP App, companion `code-factory-lsp`, and `cf-ci-runner.py`.
   - `rules/AGENTS.md`: concise `v3.2.0` note referencing `mcp_config.json` (Mission Control), opt-in `plugins/code-factory-lsp/`, and `scripts/cf-ci-runner.py`; **strictly `<= 10,240` bytes (`<= 10 KB`)**.

2. **`scripts/check_docs_sync.py` Extensions:**
   - Add `"mcp_config.json"`, `"mcp-apps/*/package.json"`, `"mcp-apps/*/src/*"`, `"plugins/code-factory-lsp/plugin.json"`, `"plugins/code-factory-lsp/mcp_config.json"`, `"plugins/code-factory-lsp/skills/*/SKILL.md"`, `"plugins/code-factory-lsp/scripts/*"`, `"scripts/cf-ci-runner.py"`, `"templates/github/cf-pr-gate.yml"` to `SURFACE_PATTERNS`.
   - Extend `collect_inventory` with `companion_plugins` (`plugins/code-factory-lsp` + `cf-code-intel`), `mcp_apps` (`mission-control`), and `ci_runners` (`scripts/cf-ci-runner.py`), keeping base `inv["skills"]` at `20` and adding companion/CI `cf-*` identifiers (`cf-code-intel`, `cf-ci-runner`) to `known_cf` so `CF_TOKEN_RE` produces zero false positives.

3. **`academy/src/lib/schemas.ts`, `repository.ts`, `RepoResourceExplorer.tsx`, `sync-resources.ts`:**
   - `RepoResourceCategorySchema`: add `"mcp-app"`, `"companion-plugin"`, `"ci-runner"`.
   - `RepoManifestSchema.counts`: add `mcpApps: z.number().int().nonnegative().default(0)`, `companionPlugins: z.number().int().nonnegative().default(0)`, `ciRunners: z.number().int().nonnegative().default(0)`.
   - `sync-resources.ts`: allowlist-ingest compact text sources ONLY (excluding `node_modules/` and compiled `dist/app.html`):
     - `mcp_config.json`, `mcp-apps/mission-control/package.json`, `mcp-apps/mission-control/src/server.ts` (`category: "mcp-app"`)
     - `plugins/code-factory-lsp/{plugin.json,mcp_config.json,skills/cf-code-intel/SKILL.md,scripts/check-lsp-prereqs.sh}` (`category: "companion-plugin"`)
     - `scripts/cf-ci-runner.py`, `templates/github/cf-pr-gate.yml` (`category: "ci-runner"`)
   - `CiBudgetSarifLabSchema` added to `MicroLabSchema` discriminated union (`kind: "ci-budget-sarif"`):
     ```ts
     export const CiStreamTraceScenarioSchema = z.object({
       id: z.string().regex(/^[a-z0-9-]+$/).max(60),
       label: z.string().min(1).max(120),
       eli5Label: z.string().min(1).max(120),
       model: z.enum(["gemini-2.5-flash", "gemini-2.5-pro", "gemini-4-neon"]),
       simulatedTurns: z.number().int().min(1).max(40),
       simulatedSeconds: z.number().int().min(5).max(900),
       inputTokens: z.number().int().min(0).max(5_000_000),
       cacheReadTokens: z.number().int().min(0).max(5_000_000),
       outputTokens: z.number().int().min(0).max(1_000_000),
       thinkingTokens: z.number().int().min(0).max(1_000_000),
       expectedVerdict: z.enum(["SHIP", "BLOCK"]),
       sampleDefectRuleId: z.string().min(1).max(40),
       sampleDefectFile: z.string().min(1).max(120),
       sampleDefectLine: z.number().int().min(1).max(10000),
       explanation: z.string().min(1).max(280),
     });

     export const CiBudgetSarifLabSchema = MicroLabBaseSchema.extend({
       kind: z.literal("ci-budget-sarif"),
       defaultScenarioId: z.string().min(1).max(60),
       defaultMaxTurns: z.number().int().min(1).max(30).default(12),
       defaultMaxSeconds: z.number().int().min(30).max(900).default(300),
       defaultMaxBudgetUsd: z.number().min(0.1).max(10).default(1.5),
       targetMaxTurns: z.number().int().min(1).max(30).default(12),
       targetMaxBudgetUsd: z.number().min(0.1).max(10).default(1.5),
       scenarios: z.array(CiStreamTraceScenarioSchema).min(2).max(4),
     });
     ```

4. **`academy/src/lib/micro-lab-engine.ts` & `InteractiveMicroLab.tsx`:**
   - Pure deterministic `evaluateCiBudgetSarifLab(lab, config)` returning `{ estimatedUsd, turnsUsed, secondsUsed, breakerStatus: "PASS" | "CIRCUIT_BREAKER_MAX_TURNS" | "CIRCUIT_BREAKER_TIMEOUT" | "CIRCUIT_BREAKER_MAX_BUDGET" | "UNSAFE_CI_CONFIG", sarifPreview, junitSummary, passed }` (passes when `--sandbox` is enabled, `--dangerously-skip-permissions` is OFF, `healthy` scenario completes with `PASS` within target turn/USD caps, and learner verifies breaker catches the runaway spike OR satisfies explicit target config). Zero hardcoded hex literals in `.tsx`; Tailwind `@theme` classes only.

5. **Course 09 (`academy/content/courses/mission-control-and-ci/course.json`) & Data Updates:**
   - `number: 9`, `slug: "mission-control-and-ci"`, `id: "mission-control-and-ci"`, `threeScenePreset: "hook-pipeline"`, `accentTone: "cyan"`.
   - `illustration`: `/media/illustrations/mission-control-and-ci-studio.jpg` (studio architectural cutaway).
   - `video`: `provider: "mp4"`, `embedUrl: "/media/mission-control-and-ci-explainer.mp4"` (`24s` `1280×720` H.264 `yuv420p` `+faststart`, AAC stereo, 6 synced chapters `0s/4s/8s/12s/16s/20s`), `posterSrc: "/media/illustrations/mission-control-and-ci-studio.jpg"`.
   - `CourseEmblem.tsx`: add `"mission-control-and-ci"` theme & SVG artwork (control-plane radar + LSP symbol brackets + budget shield using `--color-*` tokens).
   - `6` ELI5+Pro steps covering: (1) Mission Control MCP App (`ui://`, `aux_pane` & `global`, CSP, `visibility: ["app"]`), (2) Live `.memory/` & two-phase `cf-rewind` inside Mission Control, (3) Sidecar & `auto-memory.md` telemetry pane, (4) Companion `code-factory-lsp` (`mcp-language-server` + `ast-grep` + `check-lsp-prereqs.sh`), (5) `cf-ci-runner.py` budget/turn/time circuit breakers on `agy -p stream-json`, (6) SARIF 2.1.0 + JUnit XML + read-only GitHub PR Gate.
   - `4` Prompt Vault cards (`cf-prompt-mission-control`, `cf-prompt-code-intel` with `skillRef: "cf-code-intel"`, `cf-prompt-ci-gate` with `skillRef: "cf-qa-review"`, `cf-prompt-sarif-triage` with `skillRef: "cf-triage"`).
   - `harness-comparison.ts`: update Dimensions `#2`, `#6`, `#9`, `#11`, `#12` (`v3.2.0` shipped status closing the final 3 gaps); `four-domain-cases.ts`: update Domain 4 (`harness`) to `v3.2.0` (`plans/code-factory-v3-2-phase3-spec.md`).

---

## 4. Security, CSP, Path Traversal, Secret Redaction & Performance Invariants

- [ ] **MCP App CSP & Bundle Isolation:** Single-file HTML `dist/app.html` (`< 10 MiB`, target `< 500 KiB`) with zero external `<script src>`, `<link rel="stylesheet">`, `fetch()`, XHR, or WebSocket calls; `_meta.ui.csp` keeps all domain lists empty (`default-src 'none'`).
- [ ] **Workspace Containment & Symlink Rejection:** Both `mcp-apps/mission-control` (`workspace-guard.ts`) and `scripts/cf-ci-runner.py` validate `--cwd`/`workspacePath` canonically (`realpathSync` / `Path.resolve()`), reject symlinks, reject `.git/` and `.env*` reads/opens, and reject traversal (`..`).
- [ ] **Zero Shell String Concatenation:** All subprocess invocations (`python3 rewind.py`, `python3 sidecar.py`, `agy -p`) strictly use `spawn`/`subprocess.Popen` with `argv` array and `shell: false`.
- [ ] **Two-Phase Rewind Confirmation Gate:** `mc_checkpoint_restore` defaults to `apply: false` (`--dry-run`) and refuses `apply: true` unless supplied a valid, unexpired (`120s` TTL), single-use `confirmationToken` matching the exact `(workspaceRoot, targetSha/id)`.
- [ ] **`CallToolResult` `1 MiB` Cap & Surface Capability Gating:** `open_mission_control` stays `<= 64 KiB`; `mc_checkpoint_diff` caps diffs at `512 KiB`; UI never crashes when `message`/`updateModelContext` are absent (`global` view) or `toggle-aux-pane` returns `-32601` / `isError`.
- [ ] **Secret Redaction & Secret-Guard Compatibility:** All outputs from `mission-control` (`content`, `structuredContent`, diffs, audit logs) and `cf-ci-runner.py` (verdict, SARIF, JUnit) strip ANSI and redact secrets (`SECRET_REDACTION_PATTERNS`). Any unit test constructing synthetic secret strings MUST build them dynamically (e.g., `"sk-" + "ant-" + ...`) so [`hooks/secret-guard.py`](file:///Users/ralphb/Projects_Personal/Project_Antigravity/hooks/secret-guard.py) allows writing the test file.
- [ ] **Read-Only Sandboxed CI Execution:** `cf-ci-runner.py` always passes `--sandbox`, never passes `--dangerously-skip-permissions`, and `templates/github/cf-pr-gate.yml` enforces `permissions: contents: read` + `security-events: write`.
- [ ] **Academy & Rules Bounds:** `academy/package.json` has `0` changes, zero hardcoded `#hex` or `opacity-55` in TSX, zero `NEXT_PUBLIC_*` secrets or `service_role`, and `wc -c rules/AGENTS.md <= 10240`.

---

## 5. Deterministic Test Matrix

| Suite | Command | Mandatory Verification Assertions |
| :--- | :--- | :--- |
| **MCP App Mission Control** | `cd mcp-apps/mission-control && npm ci && npm run build && npm run typecheck && npm test && npm audit --audit-level=high` | `dist/app.html` single-file HTML (`text/html;profile=mcp-app`, `< 1 MiB`, zero external `https://` `<script>`/`<link>`); `open_mission_control({})` empty-arg schema & `aux_pane` + `global` `_meta`; `<= 64 KiB` result; `visibility: ["app"]` tools (`mc_workspace_overview`, `mc_read_memory_doc` rejecting `.env`/traversal, `mc_checkpoint_restore` failing closed without valid single-use `confirmationToken`, `mc_sidecar_status` redacting secrets); `<= 4` concurrent call guard; `0` High/Critical CVEs. |
| **Companion Plugin `code-factory-lsp`** | `python3 -m unittest hooks/test_phase3_lsp.py -v && bash -n plugins/code-factory-lsp/scripts/check-lsp-prereqs.sh` | Valid `plugin.json`; `mcp_config.json` scopes `variables` strictly inside `mcpServers.<name>.variables` with zero reserved `${PLUGIN_ROOT}`/`${PLUGIN_DATA}` duplication in `env`; `check-lsp-prereqs.sh --json` outputs valid JSON for both mocked-present and empty `PATH` without mutating host packages. |
| **Headless CI Runner (`cf-ci-runner.py`)** | `python3 -m unittest hooks/test_phase3_ci_runner.py -v` | `--dry-run` verifies exact `agy -p --output-format stream-json --sandbox` argv (no `--dangerously-skip-permissions`); `--mock-stream` deterministically exercises `SHIP` (`0`), `BLOCK` (`1`), malformed/missing verdict fail-closed (`2`), `--max-turns` circuit breaker (`3`), `--max-seconds` timeout (`4`), `--max-budget-usd` circuit breaker (`5`); verifies secret redaction, valid `xml.etree.ElementTree` JUnit XML, valid SARIF `2.1.0` schema + relative artifact URIs, and least-privilege `cf-pr-gate.yml` assertions. |
| **Hooks, Sidecar, Workflows & Docs Sync** | `python3 -m unittest discover -s hooks -p "test_*.py" -v && ruff check hooks/ sidecars/ workflows/ skills/cf-rewind/ scripts/ && python3 scripts/check_docs_sync.py --changed && python3 workflows/validate_workflows.py && wc -c rules/AGENTS.md` | All existing + new Python suites `100%` pass; `ruff` `0` errors; `check_docs_sync.py --changed` `0` drift; `validate_workflows.py` `2/2` pass; `rules/AGENTS.md <= 10240` bytes. |
| **Node Plugin Scripts** | `node --test skills/cf-*/scripts/*.test.mjs skills/cf-verify-map/scripts/test_run_verify_map.mjs` | Existing `38/38` Node plugin tests remain `100%` green. |
| **Academy Sync & Full Stack** | `cd academy && pnpm run sync:resources && bash ../skills/cf-next-verify/scripts/verify-stack.sh . --coverage && pnpm audit --audit-level=high` | `pluginVersion: "3.2.0"`, `10` courses (`[0..9]`), `20/20` root skills + `cf-code-intel` companion prompt traceability, `10/10` playable MP4s & posters on disk, `evaluateCiBudgetSarifLab` + `CiBudgetSarifLabView` unit/UI tests green (`>= 95%` coverage on `micro-lab-engine.ts`), `0` `tsc`/`eslint`/`depcruise` errors, `0` High/Critical CVEs. |
| **Multi-Viewport & Stage 4 Decoupled QA** | `cd academy && pnpm run verify:map` + decoupled `cf-reviewer` (`cf-eval`) + `browser` | `verify:map` across all `10` courses at `375px`, `768px`, `1440px` (`0px` overflow, `0` console/page/network errors); live interactive `browser` verification of Course 09 video + `ci-budget-sarif` micro-lab; explicit `SHIP` verdict in `.memory/qa-report.md`. |

---

## 6. Non-Overlapping Parallel Implementation Partitions & Rollback Plan

### Selective Autonomy Matrix (`rules/AGENTS.md` §8)
| Workstream | Tier | Rationale |
| :--- | :--- | :--- |
| **Task 0** (`plugin.json`, `mcp_config.json`, `schemas.ts`, `repository.ts`, `contracts.ts`) | **Human-Lit** | Plugin MCP entrypoint contract (`${PLUGIN_ROOT}`), zero-variable activation, and shared Zod schemas |
| **Partition 1** (`mcp-apps/mission-control/**`, `.gitignore`) | **Human-Lit** | CSP bundle isolation, symlink/path guards, secret redaction, and two-phase `cf-rewind` confirmation gate |
| **Partition 2** (`plugins/code-factory-lsp/**`, `hooks/test_phase3_lsp.py`) | **Lights-Out** | Bounded by `mcp_config.json` variable validation, `bash -n`, and read-only `check-lsp-prereqs.sh --json` |
| **Partition 3** (`scripts/cf-ci-runner.py`, `templates/github/cf-pr-gate.yml`, `hooks/test_phase3_ci_runner.py`) | **Human-Lit** | Process termination circuit breakers, fail-closed verdict parsing, SARIF/JUnit correctness, and read-only CI perms |
| **Partition 4** (`rules/AGENTS.md`, `README.md`, `scripts/check_docs_sync.py`, `academy/scripts/sync-resources.ts`, UI/data/Course 09) | **Lights-Out** | Bounded by `wc -c <= 10240`, `CourseSchema`, `depcruise`, `verify-stack.sh`, and `check_docs_sync.py` |
| **Coordinator Synthesis** (`sync:resources`, `check_docs_sync.py --write`, `.memory/architecture.md`) | **Lights-Out** | Deterministic manifest & inventory regeneration after Partitions 1–4 complete |
| **Partition 5 (`cf-tester`)** (`academy/tests/*`, `hooks/test_docs_sync.py`, `.memory/feature-map.md`) | **Lights-Out (Decoupled)** | Independent verification suite without altering source modules |
| **Stage 4 QA (`cf-reviewer` + `browser`)** | **Human-Lit Mandatory** | Clean-context Dual-Axis Eval (`cf-eval`) + 3-viewport browser QA → `.memory/qa-report.md` |

### Execution Order & Exclusive File Ownership Matrix

1. **Task 0 (Coordinator Prerequisite — Execute Sequentially First + Run `npm install` & `npm audit` in `mcp-apps/mission-control/` under HITL dependency approval)**
2. **Parallel Swarm Wave (Partitions 1, 2, 3, and 4 Execute Concurrently — Zero File Overlap, `4 <= 5` Concurrency Cap)**
3. **Coordinator Synthesis (`cd academy && pnpm run sync:resources`, `python3 scripts/check_docs_sync.py --write`, update `.memory/architecture.md` prose, verify `wc -c rules/AGENTS.md <= 10240`)**
4. **Verification Wave (Partition 5 `cf-tester` → Stage 4 Decoupled `cf-reviewer` `cf-eval` + `browser`)**

| Phase / Worker | Exclusive Owned Files (Allowed to Create / Edit) | Explicitly Forbidden Files |
| :--- | :--- | :--- |
| **Task 0 (`Coordinator`)** | `plugin.json`, `mcp_config.json`, `academy/src/lib/schemas.ts`, `academy/src/lib/repository.ts`, `academy/src/lib/contracts.ts` | Do not edit `mcp-apps/**`, `plugins/**`, `scripts/**`, `templates/**`, `hooks/**`, `rules/**`, `README.md`, `academy/scripts/**`, `academy/src/components/**`, `academy/content/**`, or `academy/tests/**` |
| **Partition 1 (`cf-backend` — Pillar 1 MCP App)** | `mcp-apps/mission-control/package.json`, `mcp-apps/mission-control/package-lock.json`, `mcp-apps/mission-control/tsconfig.json`, `mcp-apps/mission-control/build.mjs`, `mcp-apps/mission-control/src/**`, `mcp-apps/mission-control/dist/**`, `mcp-apps/mission-control/tests/**`, `.gitignore` | `plugin.json`, `mcp_config.json`, `plugins/**`, `scripts/**`, `templates/**`, `hooks/**`, `skills/**`, `sidecars/**`, `academy/**`, `rules/**`, `README.md` |
| **Partition 2 (`cf-backend` — Pillar 2 Companion LSP)** | `plugins/code-factory-lsp/plugin.json`, `plugins/code-factory-lsp/mcp_config.json`, `plugins/code-factory-lsp/README.md`, `plugins/code-factory-lsp/skills/cf-code-intel/SKILL.md`, `plugins/code-factory-lsp/scripts/check-lsp-prereqs.sh`, `hooks/test_phase3_lsp.py` | `plugin.json`, `mcp_config.json`, `mcp-apps/**`, `scripts/**`, `templates/**`, `skills/**`, `academy/**`, `rules/**`, `README.md` |
| **Partition 3 (`cf-backend` — Pillar 3 Headless CI Runner)** | `scripts/cf-ci-runner.py`, `templates/github/cf-pr-gate.yml`, `hooks/test_phase3_ci_runner.py` | `plugin.json`, `mcp_config.json`, `mcp-apps/**`, `plugins/**`, `scripts/check_docs_sync.py`, `hooks/test_docs_sync.py`, `academy/**`, `rules/**`, `README.md` |
| **Partition 4 (`cf-frontend` — Pillar 4 Academy & Docs)** | `rules/AGENTS.md`, `README.md`, `scripts/check_docs_sync.py`, `academy/scripts/sync-resources.ts`, `academy/src/lib/micro-lab-engine.ts`, `academy/src/components/InteractiveMicroLab.tsx`, `academy/src/components/CourseEmblem.tsx`, `academy/src/components/RepoResourceExplorer.tsx`, `academy/src/data/harness-comparison.ts`, `academy/src/data/four-domain-cases.ts`, `academy/content/courses/mission-control-and-ci/course.json`, `academy/public/media/illustrations/mission-control-and-ci-studio.jpg`, `academy/public/media/mission-control-and-ci-explainer.mp4` | `plugin.json`, `mcp_config.json`, `mcp-apps/**`, `plugins/**`, `scripts/cf-ci-runner.py`, `templates/**`, `hooks/**`, `academy/package.json`, `academy/pnpm-lock.yaml`, `academy/src/lib/{schemas,repository,contracts}.ts`, `academy/tests/**`, `academy/src/data/generated-*`, `.memory/**` |
| **Coordinator Synthesis (Post-Wave)** | Runs `cd academy && pnpm run sync:resources` ONCE, runs `python3 scripts/check_docs_sync.py --write`, updates `.memory/architecture.md` prose, verifies `wc -c rules/AGENTS.md <= 10240` | All `mcp-apps/**`, `plugins/**`, `scripts/**`, `academy/tests/**` |
| **Partition 5 (`cf-tester` — Post-Synthesis)** | `academy/tests/api-routes.test.ts`, `academy/tests/schemas-and-prompts.test.ts`, `academy/tests/micro-lab-and-media.test.tsx`, `academy/tests/components.test.tsx`, `hooks/test_docs_sync.py`, `.memory/feature-map.md` | All source, MCP App, plugin, CI script, course content, and generated manifest files |
| **Stage 4 QA (`cf-reviewer` + `browser`)** | `.memory/qa-report.md` (read-only Dual-Axis Eval + 3-viewport browser QA) | All code, test, skill, plugin, CI, and course files |

### Concrete Rollback Plan
- **Runtime Disablement (Zero Code Change):** Disable `mission-control` via Antigravity **MCP Servers** settings (or remove root `mcp_config.json`); disable `code-factory-lsp` in `~/.gemini/config/config.json` (`"plugins": {"code-factory-lsp": {"enabled": false}}`); omit or remove `.github/workflows/cf-pr-gate.yml` in target repositories.
- **Git Rollback:** `git revert <commit-sha>` cleanly reverts all Phase 3 additions with zero database migrations and zero changes to `academy/package.json` or `pnpm-lock.yaml`, followed by `cd academy && pnpm run sync:resources`.

---

## 7. Senior Engineer Sign-Off Gate Checklist

- [ ] **Roadmap Sequencing Resolved:** Senior Engineer confirms **Option A** (ship Phase 3 first as `v3.2.0` / ADR-0013 / Course 09 and bump untracked Design Track drafts to `v3.3.0`/`v3.4.0`/`v3.5.0`) vs. **Option B** (ship Design Track `v3.2.0–v3.4.0` first and renumber Phase 3 to `v3.5.0` / ADR-0013 / Course 12) before locking.
- [ ] **HITL Dependency Approval:** Approve isolated npm install & audit inside `mcp-apps/mission-control/` (`@modelcontextprotocol/sdk` [MIT], `@modelcontextprotocol/ext-apps` [Apache-2.0], `zod` [MIT], `esbuild` [MIT], `typescript` [Apache-2.0], `vitest` [MIT]), while confirming **0** dependency changes in `academy/package.json` and Python stdlib.
- [ ] **Verified Antigravity Platform Contracts Accepted:** `${PLUGIN_ROOT}` + zero-variable root `mcp_config.json` + `$PLUGIN_DATA` fallback chain, scoped `mcpServers.<name>.variables` in `code-factory-lsp`, `default-src 'none'` single-file `ui://` CSP + `1 MiB` trajectory cap + `visibility: ["app"]` two-phase rewind confirmation, and `agy -p --output-format stream-json --sandbox` wrapper with client-side turn/time/USD circuit breakers.
- [ ] **Disjoint File Partitions Verified:** Task 0 + Partitions 1–4 + Synthesis + Partition 5 confirmed 100% non-overlapping.
- [ ] **Explicit Approval to Lock & Launch Stage 3 (`/teamwork`).**
