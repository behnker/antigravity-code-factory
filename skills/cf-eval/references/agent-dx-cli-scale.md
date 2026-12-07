<!-- vendored-from: jpoehnelt/skills (via google-labs-code/design.md@db977b3c1d1f309269f43d5d17ae828d54bd6ae3:.agents/skills/agent-dx-cli-scale/SKILL.md) | license: MIT | adapted: 2026-12-06 -->

> **Adapted for Code Factory:** On-demand reference (not a skill; no front matter). The scoring axes and bands are the upstream text verbatim. Changes: the relative blog link now points to an absolute author attribution, a "How Code Factory Uses This" section was added (`cf-eval` for our own scripts, `cf-research` for third-party CLIs, where `< 12/21` is a recorded risk), and **Appendix A** baseline-scores 4 existing plugin scripts. Original work Copyright (c) 2026 Justin Poehnelt (`jpoehnelt/skills`), MIT License; full notice at the end of this file (license verified via the GitHub API on 2026-12-06). The MIT copyright and permission notice from the upstream `LICENSE` applies to the verbatim portions.

# Agent DX CLI Scale

Use this scale to **evaluate any CLI** against agent-first design principles. Score each axis 0–3 and add them up for a total between 0 and 21.

> Human DX optimizes for discoverability and forgiveness.
> Agent DX optimizes for predictability and defense-in-depth.
> — Justin Poehnelt, "You Need to Rewrite Your CLI for AI Agents"

## How Code Factory Uses This
- **`cf-eval` / `cf-reviewer`:** score any new or changed `skills/*/scripts/*` or `scripts/*` CLI. Treat a score that drops from the Appendix A baseline as a Trajectory-axis `WARN`.
- **`cf-research`:** score every third-party CLI/tool under evaluation, next to the license/CVE checks. Record a total **< 12/21** as a risk in `.memory/research.md`, with the weakest axes named.
- Score only what you can verify (run `--help`, read source, try one bad input). Justify each axis in one line.

## Scoring Axes

### 1. Machine-Readable Output
Can an agent parse the output without heuristics?
| Score | Criteria |
|---|---|
| 0 | Human-only output (tables, color codes, prose). No structured format available. |
| 1 | `--output json` or equivalent exists but is incomplete or inconsistent across commands. |
| 2 | Consistent JSON output across all commands. Errors also return structured JSON. |
| 3 | NDJSON streaming for paginated results. Structured output is the default in non-TTY (piped) contexts. |

### 2. Raw Payload Input
Can an agent send the full API payload without translating it through bespoke flags?
| Score | Criteria |
|---|---|
| 0 | Only bespoke flags. No way to pass structured input. |
| 1 | Accepts `--json` or stdin JSON for some commands, but most require flags. |
| 2 | All mutating commands accept a raw JSON payload that maps directly to the underlying API schema. |
| 3 | Raw payload is first-class alongside convenience flags. The agent can use the API schema as documentation with zero translation loss. |

### 3. Schema Introspection
Can an agent discover at runtime what the CLI accepts, without pre-stuffed documentation?
| Score | Criteria |
|---|---|
| 0 | Only `--help` text. No machine-readable schema. |
| 1 | `--help --json` or a `describe` command for some surfaces, but incomplete. |
| 2 | Full schema introspection for all commands — params, types, required fields — as JSON. |
| 3 | Live, runtime-resolved schemas (e.g., from a discovery document) that always reflect the current API version. Includes scopes, enums, and nested types. |

### 4. Context Window Discipline
Does the CLI help agents control response size so their context window is protected?
| Score | Criteria |
|---|---|
| 0 | Returns full API responses with no way to limit fields or paginate. |
| 1 | Supports `--fields` or field masks on some commands. |
| 2 | Field masks on all read commands. Pagination with `--page-all` or equivalent. |
| 3 | Streaming pagination (NDJSON per page). Explicit guidance in context/skill files on field mask usage. The CLI actively protects the agent from token waste. |

### 5. Input Hardening
Does the CLI defend against the ways agents actually fail (hallucinations, not typos)?
| Score | Criteria |
|---|---|
| 0 | No input validation beyond basic type checks. |
| 1 | Validates some inputs, but does not cover agent-specific hallucination patterns (path traversals, embedded query params, double encoding). |
| 2 | Rejects control characters, path traversals (`../`), percent-encoded segments (`%2e`), and embedded query params (`?`, `#`) in resource IDs. |
| 3 | Comprehensive hardening: all of the above, plus output path sandboxing to CWD, HTTP-layer percent-encoding, and an explicit security posture — _"The agent is not a trusted operator."_ |

### 6. Safety Rails
Can agents validate before acting, and are responses sanitized against prompt injection?
| Score | Criteria |
|---|---|
| 0 | No dry-run mode. No response sanitization. |
| 1 | `--dry-run` exists for some mutating commands. |
| 2 | `--dry-run` for all mutating commands. Agent can validate requests without side effects. |
| 3 | Dry-run plus response sanitization (e.g., via Model Armor) to defend against prompt injection embedded in API data. The full request→response loop is defended. |

### 7. Agent Knowledge Packaging
Does the CLI ship knowledge in formats agents can consume at the start of a conversation?
| Score | Criteria |
|---|---|
| 0 | Only `--help` and a docs site. No agent-specific context files. |
| 1 | A `CONTEXT.md` or `AGENTS.md` with basic usage guidance. |
| 2 | Structured skill files (YAML frontmatter + Markdown) covering per-command or per-API-surface workflows and invariants. |
| 3 | Comprehensive skill library encoding agent-specific guardrails (_"always use --dry-run"_, _"always use --fields"_). Skills are versioned, discoverable, and follow a standard like OpenClaw. |

## Interpreting the Total
| Range | Rating | Description |
|---|---|---|
| 0–5 | **Human-only** | Built for humans. Agents will struggle with parsing, hallucinate inputs, and lack safety rails. |
| 6–10 | **Agent-tolerant** | Agents can use it, but they'll waste tokens, make avoidable errors, and require heavy prompt engineering to compensate. |
| 11–15 | **Agent-ready** | Solid agent support. Structured I/O, input validation, and some introspection. A few gaps remain. |
| 16–21 | **Agent-first** | Purpose-built for agents. Full schema introspection, comprehensive input hardening, safety rails, and packaged agent knowledge. |

## Bonus: Multi-Surface Readiness (unscored)
- [ ] **MCP (stdio JSON-RPC)**: typed tool invocation, no shell escaping
- [ ] **Extension / plugin install**: the agent treats the CLI as a native capability
- [ ] **Headless auth**: env vars for tokens/credentials, no browser redirect required

---

## Appendix A: Code Factory Baseline (2026-12-06, pre-v3.3.0)
Scored from source at `HEAD` (`git show HEAD:<path>` for the two `cf-design-tokens` scripts, which v3.3.0 is changing). Axes: **1** Output · **2** Payload · **3** Introspection · **4** Context · **5** Hardening · **6** Safety · **7** Knowledge.

### A.1 `skills/cf-design-tokens/scripts/generate-tokens.mjs`: **7/21 (Agent-tolerant)**
| Axis | Score | Justification |
|---|---|---|
| 1 | 0 | No `--json`. Results are one-line `PASS:`/`FAIL:`/`CONFIG_ERROR:` prose, and only exit codes 0/1/2 are machine-stable. |
| 2 | 2 | Its single command consumes a raw W3C `tokens.json` payload (`--config`) that is the schema itself. Not stdin. |
| 3 | 0 | `--help` usage string only. |
| 4 | 1 | With `--out`, it prints a single summary line. Without `--out`, it streams the whole CSS to stdout. No field control. |
| 5 | 1 | Rejects flag values starting with `-`, cyclic or missing `{ref}`s, and CSS-injection characters. `--config`/`--out` aren't sandboxed to CWD (no realpath containment). |
| 6 | 1 | No `--dry-run`. Leaving out `--out` works as a de facto preview, and `--skip-contrast` is an explicit opt-out. No sanitization needed (local data). |
| 7 | 2 | Documented in `cf-design-tokens/SKILL.md` (front matter, workflow, exit codes). |

### A.2 `skills/cf-design-tokens/scripts/validate-tokens.mjs`: **6/21 (Agent-tolerant)**
| Axis | Score | Justification |
|---|---|---|
| 1 | 1 | `--json` emits a full report, but `CONFIG_ERROR`s are prose on stderr. |
| 2 | 0 | Bespoke flags only (`--dir`, `--ignore`, `--json`). There is no structured input. |
| 3 | 0 | `--help` usage string only. |
| 4 | 0 | The violation list is unbounded, with no limit, filter or field mask (`--ignore` only excludes directories). |
| 5 | 1 | Rejects dash-prefixed values and skips `node_modules`/build dirs. `--dir` is resolved but not contained to CWD. |
| 6 | 2 | Read-only, with no mutating commands, so the dry-run criterion is met vacuously. No response sanitization. |
| 7 | 2 | Documented in `cf-design-tokens/SKILL.md`, including `@tokens-ignore-file` guidance. |

### A.3 `skills/cf-verify-map/scripts/run-verify-map.mjs`: **10/21 (Agent-tolerant)**
| Axis | Score | Justification |
|---|---|---|
| 1 | 2 | Always prints a versioned JSON report (`schemaVersion: "1.0"`), including `CONFIG_ERROR`. No NDJSON. |
| 2 | 2 | `--config` takes a raw JSON target payload, the same schema as the `json feature-map` block. |
| 3 | 0 | `--help` text only. The report schema isn't introspectable. |
| 4 | 1 | `--feature <slug>` narrows the run. No field masks; the report includes every target × viewport. |
| 5 | 2 | Routes must be `/`-rooted (rejects `//`, `\`), timeouts are bounded to 1000–60000 ms, screenshot paths are sandboxed inside `--screenshot-dir`, and non-localhost `baseUrl` is refused without `--allow-remote`. |
| 6 | 1 | No `--dry-run`, though the only side effect is screenshots. Page console text is echoed unsanitized. |
| 7 | 2 | `cf-verify-map/SKILL.md` plus `cf-qa-review` integration. |

### A.4 `scripts/cf-ci-runner.py`: **11/21 (Agent-ready)**
| Axis | Score | Justification |
|---|---|---|
| 1 | 2 | JSON summary on stdout, plus `--verdict-json`, SARIF 2.1.0 and JUnit artifacts. Argparse usage errors are still text. |
| 2 | 1 | Prompt via `--prompt`/`--prompt-file`. `--pricing-json` is the only raw JSON input; everything else is flags. |
| 3 | 0 | Argparse `--help` only. |
| 4 | 2 | Hard caps (`--max-turns`, `--max-seconds`, `--max-budget-usd`) and bounded, redacted output protect downstream context. No field masks. |
| 5 | 2 | `--cwd` resolved strictly with no symlinks, input files size-capped, output paths reject symlinked ancestors, SARIF URIs reject `..`/absolute/scheme, mandatory `--sandbox` is asserted. Outputs aren't confined to CWD. |
| 6 | 3 | `--dry-run` prints the exact sandboxed argv. Model output gets ANSI/null stripping and secret redaction, with fail-closed verdict downgrade. |
| 7 | 1 | Only referenced from always-on `rules/AGENTS.md` and the README. No dedicated skill file. |

**Baseline takeaways:** every script scores 0 on Schema Introspection. The cheapest uplift is a `--describe`/`--help --json` flag plus structured `{code,message}` stderr on config errors, which the v3.3.0 `designmd-adapter.mjs`/`design-bridge.mjs` contracts already require.

---

## Upstream License (MIT, applies to the verbatim portions)

```text
MIT License

Copyright (c) 2026 Justin Poehnelt

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
