---
name: cf-visual-assets
description: >-
  Governed visual asset pipeline for Nano Banana / Gemini image generation: versioned
  ImageBrief JSON contracts, deterministic prompt composer + token style bridge,
  zero-network asset ledger, C2PA provenance + dimension + alt + Human-Lit sign-off
  audit gate. Never invokes model APIs directly.
---

# Skill: Visual Asset Briefs & Provenance Gate (`cf-visual-assets`)

Govern AI-generated, human-created, and stock visual assets through versioned `ImageBrief` contracts, deterministic prompt composition, C2PA/dimension/alt provenance ledgers, and Human-Lit sign-off enforcement.

> [!IMPORTANT]
> **Zero-Network / Zero-Exec Boundary:** This skill **never** calls image-generation APIs, reads API keys, or executes shell commands. All scripts use Node >= 18 built-ins only. Actual image generation is performed outside the skill via the installed **Gemini API plugin** (`gemini-api image --stdin`) or Antigravity's built-in `image-generator` subagent.

## References & Resources

- Prompting methodology & 5 operations: [references/nano-banana-prompting.md](./references/nano-banana-prompting.md)
- Lighting, camera, lens & material terms: [references/creative-director-vocabulary.md](./references/creative-director-vocabulary.md)
- Starter brief template: [resources/brief.template.json](./resources/brief.template.json)
- Pinned model capabilities & dimension table: [resources/model-capabilities.json](./resources/model-capabilities.json)
- Shared lint rules (parity with Academy): [resources/brief-lint-rules.json](./resources/brief-lint-rules.json)

## End-to-End Workflow

### 1. Author a Versioned Brief
Create `design/assets/briefs/<id>.brief.json` from `resources/brief.template.json` using one of the 5 operations (`generate`, `reference-composite`, `edit`, `grounded`, `typographic`).
- Always add required Human-Lit tags: `hero` (when `usage.placement === "hero"`), `grounded-claim` (for `grounded`), `localized-copy` (when `localize[]` is non-empty), plus `real-person` or `logo-trademark` whenever applicable.
- Put literal on-image wording inside `text[]` (never unquoted inside `intent.*`).
- For `edit`, always supply `baseImage`, `change[]`, and a non-empty `preserve[]` list.

### 2. Lint the Brief
```bash
node "<path-to-this-skill>/scripts/lint-image-brief.mjs" \
  --brief design/assets/briefs/<id>.brief.json \
  --strict --json
```
- Hard limits (schema, model capability, missing references, unquoted on-image text, missing alt/tags) are **errors** (exit `1`).
- Prompt craft rules (`NEGATIVE_FRAMING`, `WEAK_LEAD_VERB`, `TAG_SOUP`, `QUALITY_TAG_ONLY`) are **warnings** by default and promoted to errors under `--strict`.
- Batch-lint a directory with `--dir design/assets/briefs`.

### 3. Compose Deterministic Prompt & `argv` (Optional Token Bridge)
When `styleFromTokens: true`, preview or bridge colors and optional `component.imagery.*` from `design/tokens.json`:
```bash
node "<path-to-this-skill>/scripts/style-from-tokens.mjs" \
  --tokens design/tokens.json --mode light --json
```
Compose the prompt file and ready-to-run `argv` JSON (printed only; never executed):
```bash
node "<path-to-this-skill>/scripts/brief-to-prompt.mjs" \
  --brief design/assets/briefs/<id>.brief.json \
  --tokens design/tokens.json \
  --out-dir design/assets/prompts \
  --json
```
Commit both `design/assets/briefs/<id>.brief.json` and `design/assets/prompts/<id>.prompt.txt`.

### 4. Generate Externally (Gemini API Plugin or `image-generator` Subagent)
Pipe the composed prompt file via `--stdin` using the `argv` emitted in Step 3:
```bash
gemini-api image --stdin \
  -m gemini-nano-banana-2.1 \
  --aspect-ratio 16:9 --image-size 1K \
  --out design/assets/out/<id>.jpg \
  -o json < design/assets/prompts/<id>.prompt.txt > /tmp/<id>.cli.json
```
For `edit` or `reference-composite`, include each `-i <path>` argument from `argv`. If the `gemini-api` CLI is not installed in the environment, delegate generation to Antigravity's `image-generator` subagent using the exact contents of `<id>.prompt.txt` and record the resulting file in Step 5.

### 5. Record in Manifest & Human-Lit Sign-Off
Ingest generated, human-authored, or stock assets into `design/assets/assets.manifest.json`:
```bash
# AI-generated asset
node "<path-to-this-skill>/scripts/record-asset.mjs" ingest \
  --file design/assets/out/<id>.jpg --origin ai \
  --brief design/assets/briefs/<id>.brief.json \
  --cli-json /tmp/<id>.cli.json

# Human-authored or stock asset
node "<path-to-this-skill>/scripts/record-asset.mjs" ingest \
  --file public/media/<id>.jpg --origin stock \
  --license "CC-BY-4.0" --source-url "https://example.org/asset" \
  --alt "Descriptive alt text" --placement inline --id <id>
```
Assets carrying any Human-Lit tag (`hero`, `real-person`, `logo-trademark`, `grounded-claim`, `localized-copy`) require explicit human approval. `hooks/hitl-gate.py` classifies both `record-asset.mjs approve` and direct edits to `design/assets/assets.manifest.json` as `force_ask`:
```bash
node "<path-to-this-skill>/scripts/record-asset.mjs" approve \
  --id <id> --by "<Reviewer Name>" --note "Reviewed framing, accuracy, and alt text"
```
Re-ingesting modified bytes automatically clears stale approvals (`sha256AtApproval`).

### 6. Run the Provenance & Quality Gate
```bash
node "<path-to-this-skill>/scripts/audit-visual-assets.mjs" --root . --json
```
Verifies manifest coverage, SHA-256 integrity, brief hash parity, C2PA container presence, exact model `outputDimensions` / render aspect ratio, alt text rules, licenses/authors, Human-Lit approvals, and placement size budgets. Projects with no manifest and no scanned images pass with `NO_ASSETS`.

## Metadata-Preserving Derivative Policy (R3)

Every `origin: "ai"` asset—including optimized derivatives recorded with `--derived-from <original-id>`—is audited for embedded C2PA provenance (`caBX`, `APP11` JUMBF, WebP `C2PA`, or XMP provenance).
- Image optimizers, resizers, and CDN transforms **must preserve C2PA/JUMBF/XMP metadata** (for example, never strip all metadata chunks when transcoding).
- If an optimization pipeline cannot preserve C2PA chunks, **ship the original generated file directly** instead of a stripped derivative. Stripping C2PA fails `audit-visual-assets.mjs` with `C2PA_MISSING`.

## Standard Exit Codes

| Code | Meaning |
|---|---|
| `0` | `PASS` (or `NO_ASSETS` on opt-in audit) |
| `1` | `FAIL` (lint/audit errors, strict warnings, `NO_STYLE_TOKENS`, `APPROVE_NOT_NEEDED`) |
| `2` | `CONFIG_ERROR` (unknown/missing flags, `PATH_OUTSIDE_ROOT`, `TOKENS_NOT_FOUND`, JSON > 256 KB, image > 50 MB, `SCAN_LIMIT`) |
