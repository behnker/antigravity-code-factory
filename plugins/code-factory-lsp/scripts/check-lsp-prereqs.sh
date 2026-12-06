#!/bin/bash
# Read-only prerequisite doctor for the opt-in code-factory-lsp companion plugin.
# Inspects PATH using pure bash builtins only (works even when PATH is empty)
# and NEVER installs, downloads, or mutates host packages or files.

set -euo pipefail

JSON_MODE=0
STRICT_MODE=0

usage() {
  printf '%s\n' \
    'Usage: check-lsp-prereqs.sh [--json] [--strict] [-h|--help]' \
    '' \
    'Read-only prerequisite checker for the code-factory-lsp companion plugin.' \
    'Inspects PATH for LSP and AST-grep host binaries and prints pinned manual' \
    'install hints for missing tools. Never installs or modifies host packages.' \
    '' \
    'Options:' \
    '  --json      Emit machine-readable JSON output' \
    '  --strict    Exit 1 if mcp-language-server or all LSP servers are unavailable' \
    '  -h, --help  Show this help message and exit 0'
}

while [ "$#" -gt 0 ]; do
  case "$1" in
    --json)
      JSON_MODE=1
      shift
      ;;
    --strict)
      STRICT_MODE=1
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      printf 'Error: unknown option: %s\n' "$1" >&2
      usage >&2
      exit 2
      ;;
  esac
done

json_escape() {
  local s="$1"
  local bs='\'
  local dq='"'
  s="${s//$bs/$bs$bs}"
  s="${s//$dq/$bs$dq}"
  s="${s//$'\n'/\\n}"
  s="${s//$'\r'/\\r}"
  s="${s//$'\t'/\\t}"
  printf '%s' "$s"
}

json_string_array() {
  local first=1
  local item
  printf '['
  for item in "$@"; do
    if [ "$first" -eq 0 ]; then
      printf ', '
    fi
    first=0
    printf '"%s"' "$(json_escape "$item")"
  done
  printf ']'
}

# Parallel indexed arrays (bash 3.2+ compatible; zero associative arrays).
BIN_NAMES=()
BIN_FOUND=()
BIN_PATHS=()
BIN_MATCHED=()
BIN_LICENSES=()
BIN_HINTS=()

check_binary() {
  local display_name="$1"
  local license="$2"
  local install_hint="$3"
  shift 3

  local candidate
  local resolved=""
  local matched=""
  local found="false"

  for candidate in "$@"; do
    resolved="$(type -P "$candidate" 2>/dev/null || true)"
    if [ -n "$resolved" ] && [ -x "$resolved" ]; then
      matched="$candidate"
      found="true"
      break
    fi
    resolved=""
  done

  BIN_NAMES+=("$display_name")
  BIN_FOUND+=("$found")
  BIN_PATHS+=("$resolved")
  BIN_MATCHED+=("$matched")
  BIN_LICENSES+=("$license")
  BIN_HINTS+=("$install_hint")
}

check_binary \
  "mcp-language-server" \
  "BSD-3-Clause" \
  "go install github.com/isaacphi/mcp-language-server@v0.1.1" \
  "mcp-language-server"

check_binary \
  "vtsls" \
  "MIT" \
  "npm install -g @vtsls/language-server@0.2.9 # alt: npm install -g typescript-language-server typescript" \
  "vtsls" "typescript-language-server"

check_binary \
  "pyright-langserver" \
  "MIT" \
  "npm install -g pyright@1.1.399" \
  "pyright-langserver"

check_binary \
  "gopls" \
  "BSD-3-Clause" \
  "go install golang.org/x/tools/gopls@v0.18.1" \
  "gopls"

check_binary \
  "ast-grep" \
  "MIT" \
  "brew install ast-grep # alt: cargo install ast-grep --locked" \
  "ast-grep" "sg"

check_binary \
  "uvx" \
  "MIT/Apache-2.0" \
  "brew install uv # alt: curl -LsSf https://astral.sh/uv/install.sh | sh" \
  "uvx"

check_binary \
  "npx" \
  "MIT" \
  "brew install node # optional helper for Node-based language servers" \
  "npx"

# Index map matching insertion order above:
# 0: mcp-language-server, 1: vtsls/typescript-language-server,
# 2: pyright-langserver, 3: gopls, 4: ast-grep/sg, 5: uvx, 6: npx
HAS_MCP_LS="${BIN_FOUND[0]}"
HAS_TS_LS="${BIN_FOUND[1]}"
HAS_PY_LS="${BIN_FOUND[2]}"
HAS_GO_LS="${BIN_FOUND[3]}"
HAS_AST_GREP="${BIN_FOUND[4]}"
HAS_UVX="${BIN_FOUND[5]}"

READY_SERVERS=()
MISSING_SERVERS=()
READY_LSP_COUNT=0

if [ "$HAS_MCP_LS" = "true" ] && [ "$HAS_TS_LS" = "true" ]; then
  READY_SERVERS+=("lsp-typescript")
  READY_LSP_COUNT=$((READY_LSP_COUNT + 1))
else
  MISSING_SERVERS+=("lsp-typescript")
fi

if [ "$HAS_MCP_LS" = "true" ] && [ "$HAS_PY_LS" = "true" ]; then
  READY_SERVERS+=("lsp-python")
  READY_LSP_COUNT=$((READY_LSP_COUNT + 1))
else
  MISSING_SERVERS+=("lsp-python")
fi

if [ "$HAS_MCP_LS" = "true" ] && [ "$HAS_GO_LS" = "true" ]; then
  READY_SERVERS+=("lsp-go")
  READY_LSP_COUNT=$((READY_LSP_COUNT + 1))
else
  MISSING_SERVERS+=("lsp-go")
fi

if [ "$HAS_UVX" = "true" ] && [ "$HAS_AST_GREP" = "true" ]; then
  READY_SERVERS+=("ast-grep")
else
  MISSING_SERVERS+=("ast-grep")
fi

OK_JSON="true"
EXIT_CODE=0
if [ "$STRICT_MODE" -eq 1 ]; then
  if [ "$HAS_MCP_LS" != "true" ] || [ "$READY_LSP_COUNT" -eq 0 ]; then
    OK_JSON="false"
    EXIT_CODE=1
  fi
fi

if [ "$JSON_MODE" -eq 1 ]; then
  printf '{\n'
  printf '  "ok": %s,\n' "$OK_JSON"
  printf '  "readyServers": '
  if [ "${#READY_SERVERS[@]}" -gt 0 ]; then
    json_string_array "${READY_SERVERS[@]}"
  else
    printf '[]'
  fi
  printf ',\n'
  printf '  "missingServers": '
  if [ "${#MISSING_SERVERS[@]}" -gt 0 ]; then
    json_string_array "${MISSING_SERVERS[@]}"
  else
    printf '[]'
  fi
  printf ',\n'
  printf '  "binaries": [\n'

  total="${#BIN_NAMES[@]}"
  idx=0
  while [ "$idx" -lt "$total" ]; do
    comma=","
    if [ "$idx" -eq $((total - 1)) ]; then
      comma=""
    fi
    printf '    {\n'
    printf '      "name": "%s",\n' "$(json_escape "${BIN_NAMES[$idx]}")"
    printf '      "found": %s,\n' "${BIN_FOUND[$idx]}"
    printf '      "path": "%s",\n' "$(json_escape "${BIN_PATHS[$idx]}")"
    printf '      "matchedBinary": "%s",\n' "$(json_escape "${BIN_MATCHED[$idx]}")"
    printf '      "license": "%s",\n' "$(json_escape "${BIN_LICENSES[$idx]}")"
    printf '      "installHint": "%s"\n' "$(json_escape "${BIN_HINTS[$idx]}")"
    printf '    }%s\n' "$comma"
    idx=$((idx + 1))
  done

  printf '  ]\n'
  printf '}\n'
  exit "$EXIT_CODE"
fi

printf 'Code Factory LSP & AST Prerequisite Check (read-only)\n'
printf '=====================================================\n\n'

printf 'Binaries:\n'
total="${#BIN_NAMES[@]}"
idx=0
while [ "$idx" -lt "$total" ]; do
  if [ "${BIN_FOUND[$idx]}" = "true" ]; then
    printf '  [OK]      %-20s -> %s' "${BIN_NAMES[$idx]}" "${BIN_PATHS[$idx]}"
    if [ "${BIN_MATCHED[$idx]}" != "${BIN_NAMES[$idx]}" ]; then
      printf ' (matched alias: %s)' "${BIN_MATCHED[$idx]}"
    fi
    printf '\n'
  else
    printf '  [MISSING] %-20s (license: %s)\n' "${BIN_NAMES[$idx]}" "${BIN_LICENSES[$idx]}"
    printf '            Install manually: %s\n' "${BIN_HINTS[$idx]}"
  fi
  idx=$((idx + 1))
done

printf '\nMCP Server Readiness:\n'
if [ "${#READY_SERVERS[@]}" -gt 0 ]; then
  printf '  Ready:   %s\n' "${READY_SERVERS[*]}"
else
  printf '  Ready:   (none)\n'
fi

if [ "${#MISSING_SERVERS[@]}" -gt 0 ]; then
  printf '  Missing: %s\n' "${MISSING_SERVERS[*]}"
else
  printf '  Missing: (none)\n'
fi

if [ "${BIN_MATCHED[1]}" = "typescript-language-server" ]; then
  printf '\nNote: typescript-language-server was found instead of vtsls. Update --lsp in mcp_config.json or install @vtsls/language-server.\n'
fi

if [ "$EXIT_CODE" -ne 0 ]; then
  printf '\nStrict check failed: mcp-language-server and at least one LSP server binary are required.\n' >&2
fi

exit "$EXIT_CODE"
