---
name: cf-code-intel
description: >-
  Guides agents on when to use compiler-backed LSP tools (goToDefinition,
  findReferences, hover, diagnostics) and structural AST queries (ast-grep)
  from the opt-in code-factory-lsp companion plugin instead of raw regex
  search, with safe fallback when the plugin is not enabled.
---

# Skill: Semantic LSP & Structural AST Intelligence (`cf-code-intel`)

Use this skill whenever navigating symbols, tracing call graphs, validating types/diagnostics, or searching/refactoring code patterns across a codebase.

## Tool Selection Matrix

| Task | Preferred Tool | Why |
| :--- | :--- | :--- |
| Jump to where a symbol is declared (`goToDefinition`) | **LSP (`mcp-language-server`)** | Resolves imports, re-exports, overloaded signatures, and aliased paths accurately. |
| Find every call site or type consumer (`findReferences`) | **LSP (`mcp-language-server`)** | Avoids false positives from comments, strings, or unrelated symbols with the same name. |
| Inspect inferred types & docstrings (`hover`) | **LSP (`mcp-language-server`)** | Surfaces compiler-computed signatures without reading entire dependency chains. |
| Check compiler errors/warnings after an edit (`diagnostics`) | **LSP (`mcp-language-server`)** | Fast incremental feedback on broken imports, type mismatches, and unused bindings. |
| Find or audit code patterns structurally (`ast-grep`) | **AST (`ast-grep-mcp`)** | Matches multi-line syntax trees (e.g., unsafe `eval($X)`, unvalidated handlers, specific JSX/hook shapes) while ignoring comments and formatting. |
| Search plain text, docs, logs, or config literals | **Text (`rg` / `grep`)** | Fastest for non-code files (`.md`, `.json`, `.yml`, error messages). |

## Workflow

1. **Prefer LSP for Symbol Semantics:**
   - Before renaming, deleting, or changing a function/type signature, run `findReferences` and `goToDefinition` via the active language server (`lsp-typescript`, `lsp-python`, or `lsp-go`).
   - After multi-file edits, inspect `diagnostics` on modified files to catch type or import regressions early.
2. **Prefer `ast-grep` for Structural Queries:**
   - Use `ast-grep` when regex would be brittle across line breaks, whitespace, destructuring, or string literals (for example, auditing raw SQL concatenation, missing middleware calls, or deprecated API usages).
   - Keep `ast-grep` queries scoped to target directories and languages so results stay concise.
3. **Check Prerequisites (Read-Only):**
   - To verify which host binaries are installed without modifying the machine, run:
     ```bash
     bash "${PLUGIN_ROOT}/scripts/check-lsp-prereqs.sh" --json
     ```
   - Never auto-install global packages (`npm install -g`, `go install`, `brew install`, `pipx`) on behalf of the user; report the printed `installHint` commands for human approval instead.
   - In locked-down environments, pin `ast-grep-mcp` in `mcp_config.json` to an exact commit SHA instead of `@main` (see `plugins/code-factory-lsp/README.md`).

## Fallback When `code-factory-lsp` Is Unavailable

If the `code-factory-lsp` companion plugin is not enabled, a language server is disabled (`lsp-python`, `lsp-go`), or an LSP/AST tool returns unavailable:

1. **Do not block or attempt to install binaries.**
2. Fall back cleanly to:
   - `rg` / workspace search for symbol lookups and references, verifying matches by reading the surrounding imports and declarations.
   - Project compiler and lint commands (`tsc --noEmit`, `pyright`, `go vet ./...`, `ruff check`) for authoritative diagnostics.
3. Mention in your verification notes if semantic LSP checks were skipped due to the companion plugin not being enabled.
