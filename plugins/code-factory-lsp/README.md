# Code Factory LSP & AST Intelligence (`code-factory-lsp`)

`code-factory-lsp` is an **opt-in companion plugin** for Enterprise Code Factory (`v3.2.0`). It exposes compiler-backed Language Server Protocol (LSP) tools via `mcp-language-server` (`vtsls` / `typescript-language-server`, `pyright-langserver`, `gopls`) and structural AST search via `ast-grep-mcp`.

It ships in its own plugin directory (`plugins/code-factory-lsp/`) so the core `code-factory` plugin stays zero-variable, zero-native-binary, and immediately active on install.

## 1. Check Host Prerequisites (Read-Only)

Run the included doctor script before enabling the plugin. It **only inspects `PATH`** and never installs or modifies host packages:

```bash
./plugins/code-factory-lsp/scripts/check-lsp-prereqs.sh
# Machine-readable JSON report:
./plugins/code-factory-lsp/scripts/check-lsp-prereqs.sh --json
# Strict mode (exits 1 if mcp-language-server or all LSP binaries are missing):
./plugins/code-factory-lsp/scripts/check-lsp-prereqs.sh --json --strict
```

### Manual Binary Installation (Install Only What You Need)

| Binary | Used By | License | Pinned Manual Install Command |
| :--- | :--- | :--- | :--- |
| `mcp-language-server` | `lsp-typescript`, `lsp-python`, `lsp-go` | BSD-3-Clause | `go install github.com/isaacphi/mcp-language-server@v0.1.1` |
| `vtsls` *(or `typescript-language-server`)* | `lsp-typescript` | MIT | `npm install -g @vtsls/language-server@0.2.9` *(alt: `npm install -g typescript-language-server typescript`)* |
| `pyright-langserver` | `lsp-python` | MIT | `npm install -g pyright@1.1.399` |
| `gopls` | `lsp-go` | BSD-3-Clause | `go install golang.org/x/tools/gopls@v0.18.1` |
| `ast-grep` *(or `sg`)* | `ast-grep` | MIT | `brew install ast-grep` *(or `cargo install ast-grep --locked`)* |
| `uvx` (`uv`) | `ast-grep` | MIT / Apache-2.0 | `brew install uv` *(or `curl -LsSf https://astral.sh/uv/install.sh \| sh`)* |
| `npx` (Node.js LTS, optional) | Node LSP tooling | MIT | `brew install node` |

## 2. Enable the Companion Plugin in Antigravity

Symlink `plugins/code-factory-lsp` into your Antigravity user plugins directory (replace `/path/to/Project_Antigravity` with your absolute checkout path):

```bash
mkdir -p ~/.gemini/config/plugins
ln -s /path/to/Project_Antigravity/plugins/code-factory-lsp ~/.gemini/config/plugins/code-factory-lsp
```

## 3. Configure `WORKSPACE_ROOT` & Verify in Antigravity

Because `lsp-typescript`, `lsp-python`, and `lsp-go` declare a required `WORKSPACE_ROOT` variable scoped inside `mcpServers.<name>.variables`, Antigravity keeps each LSP server paused until you supply its workspace path:

1. In Antigravity, open **Additional Options (...) > MCP Servers**.
2. Locate the `code-factory-lsp` servers (`lsp-typescript`, `ast-grep`, and optional `lsp-python` / `lsp-go`).
3. Set **`WORKSPACE_ROOT`** to the absolute path of the repository you want indexed (for example `/Users/<you>/Projects/my-app`).
4. Optional: `lsp-python` and `lsp-go` ship with `"disabled": true` so missing runtimes do not trigger startup errors. Enable them in **Additional Options (...) > MCP Servers** (or copy/override in your local MCP config) once `pyright-langserver` or `gopls` is installed.
5. Confirm that the server status shows connected and that LSP (`goToDefinition`, `findReferences`, `hover`, `diagnostics`) and `ast-grep` tools appear in the server's tool list.

> **Using `typescript-language-server` instead of `vtsls`:** `mcp_config.json` defaults to `vtsls`. If your environment prefers `typescript-language-server`, update `--lsp` from `"vtsls"` to `"typescript-language-server"` in your local configuration.

## 4. Security & Supply-Chain Pinning

- **Pin `ast-grep-mcp` in Locked-Down Environments:** By default, `mcp_config.json` launches `uvx --from git+https://github.com/ast-grep/ast-grep-mcp@main ast-grep-server`. For air-gapped or strictly pinned team environments, replace `@main` with a verified commit SHA (for example `git+https://github.com/ast-grep/ast-grep-mcp@<40-char-commit-sha>`) after auditing the upstream commit.
- **Scoped Variables Only:** All user variables live strictly inside `mcpServers.<server>.variables` (never top-level `variables`, never raw OS `$WORKSPACE` interpolation, and never duplicating reserved `${PLUGIN_ROOT}` or `${PLUGIN_DATA}` in `env`).

## 5. Rollback / Disable

To disable without deleting the repo checkout, either add an entry to `~/.gemini/config/config.json`:

```json
{
  "plugins": {
    "code-factory-lsp": { "enabled": false }
  }
}
```

or remove the symlink:

```bash
rm ~/.gemini/config/plugins/code-factory-lsp
```
