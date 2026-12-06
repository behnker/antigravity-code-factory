# Feature Spec: `cf-visual-assets` — Image Briefs, Provenance Gate & Academy Course 11 (`code-factory` v3.4.0)

**Status:** Locked (Approved 2026-12-06 by Ralph). **Implementation blocked on:** `plans/design-md-integration-spec.md` (`v3.3.0` / Course 10 `design-contracts`) shipping first. *(Renumbered 2026-12-06 to the current roadmap: Phase 3 = `v3.2.0` / Course 09; DESIGN.md = `v3.3.0` / Course 10; **this spec = `v3.4.0` / Course 11**; Frontend Craft = `v3.5.0` / Course 12. Only numbering changed; scope and contracts are unchanged since the lock.)*
**Date:** 2026-12-06
**Research Input:** [`nano-banana-evaluation.md`](file:///Users/ralphb/.gemini/antigravity/brain/c46242a8-7306-4485-9358-967a6cfff318/nano-banana-evaluation.md) (Stage 1 evaluation of Google Cloud's *Ultimate Nano Banana prompting guide*, 2026-03-05) plus the Gemini API docs `gemini-api-guides/image-generation.md` (Nano Banana 2.1 aspect ratio / size table, read 2026-12-06)
**Related ADR:** [`0011-visual-asset-briefs-and-provenance-gate.md`](file:///Users/ralphb/Projects_Personal/Project_Antigravity/.memory/decisions/0011-visual-asset-briefs-and-provenance-gate.md)
**Baseline:** `code-factory` v3.3.0 (20 skills, 11 courses `00–10`, incl. Course 10 `design-contracts`)
**Grill-Me Answers (2026-12-06):** A1 the skill never calls the model · A2 C2PA presence check only, fail closed for `origin: ai` · A3 five asset tags always need human sign-off · A4 hard limits are errors, style rules are warnings (`--strict` promotes them) · A5 real committed Nano Banana images in the dedicated course (the release number originally chosen in A5 was superseded by the renumbered roadmap: v3.4.0 / Course 11)

---

## 1. Overview, Goals & Explicit Non-Goals

### 1.1 Problem Statement
1. **Generated images ship ungoverned.** The Factory checks code, tokens, SEO and 3D, but nothing checks AI images. Prompts are throwaway free text, so nobody can reproduce or audit an image.
2. **Prompt quality is unchecked.** The guide's rules (lead with a verb, say what you want rather than what you don't, quote on-image text, tell an edit what to keep) aren't enforced anywhere. Teams re-roll images instead of editing them.
3. **No provenance.** Google embeds C2PA and SynthID in every output. Optimizers and CMS pipelines can silently strip the C2PA metadata, and nothing notices.
4. **Layout-shift and accessibility gaps.** Declared and real dimensions drift apart, and alt text is optional.
5. **High-risk images don't get human sign-off.** Real people, logos, claims pulled from web search, translated copy and hero imagery can all ship without a human approving them.

### 1.2 Goals
- **G1 Brief contract:** a versioned `ImageBrief` JSON contract. It's a discriminated union over the guide's 5 operations: `generate | reference-composite | edit | grounded | typographic`.
- **G2 Linter:** `lint-image-brief.mjs`. Hard limits are errors; style rules are warnings, promoted to errors with `--strict`.
- **G3 Prompt composer:** `brief-to-prompt.mjs`. Deterministic: builds the prompt text and a ready `gemini-api image` argv, and **never runs it** (A1).
- **G4 Token style bridge:** `style-from-tokens.mjs`. Turns `design/tokens.json` (and therefore DESIGN.md, via the v3.3.0 bridge) into a reusable `[Style]` block.
- **G5 Asset ledger:** `record-asset.mjs`. Records a generated or sourced file into `design/assets/assets.manifest.json` with its sha256, brief hash, model, response id, dimensions and C2PA status.
- **G6 Asset gate:** `audit-visual-assets.mjs`. Checks provenance, C2PA, sign-off, exact dimensions, alt text, size budgets and licences. Plugged into `cf-qa-gate`, `cf-qa-review` and `cf-website-factory`.
- **G7 Sign-off can't be faked:** `record-asset.mjs approve` is classified `force_ask` in `hooks/hitl-gate.py`, so an agent can't approve its own work.
- **G8 Academy Course 11 `creative-direction`:** 7 steps, 6 prompt cards, a new `image-brief-lab` micro-lab, a 24 s explainer MP4, and 3 committed real Nano Banana before/after pairs that pass the gate as dogfood.
- **G9:** Skill count becomes **21**. Traceability goes 21/21. `plugin.json` → `3.4.0`.

### 1.3 Explicit Non-Goals
- **No model calls from the plugin.** No API keys, no network access, no `fetch`. Generation goes through the installed **Gemini API plugin** (`gemini-api image`) or the built-in `image-generator` subagent.
- No SynthID detection. It's a pixel-level watermark that can't be checked locally. No C2PA signature or cryptographic validation (needs a dependency; deferred).
- No video or music pipeline (Nano Banana keyframes → Omni/Veo → Lyria). Backlog for v3.6.0+.
- No new npm or PyPI dependencies, in the plugin root or in `academy/` (`package.json` and lock files unchanged).
- No runtime API calls, secrets, auth or server state in `academy/`. Labs grade text structure deterministically.
- No real people, likenesses, logos or trademarks in the dogfood images.
- No copying of the Google blog text. References are our own summary with attribution and a link.

### 1.4 Success Criteria (Machine Oracles)
| # | Oracle | Pass condition |
|---|---|---|
| S1 | `node --test skills/cf-visual-assets/scripts/*.test.mjs` | All pass; ≥ 95% branch coverage on `brief-schema.mjs`, `lint-image-brief.mjs`, `image-headers.mjs`, `audit-visual-assets.mjs` (`node --test --experimental-test-coverage`) |
| S2 | `lint-image-brief.mjs` on `fixtures/briefs/bad-*.brief.json` | exit `1` with exactly the expected code per fixture (golden table `brief-lint-golden.json`) |
| S3 | `lint-image-brief.mjs` on `fixtures/briefs/good-*.brief.json` (one per operation) | exit `0`, zero findings; also zero findings with `--strict` |
| S4 | `brief-to-prompt.mjs` run twice on each good fixture | Byte-identical stdout; matches committed `*.prompt.golden.txt` |
| S5 | `audit-visual-assets.mjs` on `fixtures/assets/clean/` | exit `0` |
| S6 | `audit-visual-assets.mjs` on `fixtures/assets/{stripped-c2pa,unapproved-hero,dim-mismatch,hash-drift,unmanifested,missing-alt,stock-no-license}/` | exit `1` with exactly `C2PA_MISSING`, `APPROVAL_REQUIRED`, `DIMENSION_MISMATCH`, `HASH_MISMATCH`, `UNMANIFESTED_ASSET`, `MISSING_ALT`, `LICENSE_MISSING` respectively |
| S7 | `python3 -m unittest discover -s hooks -p "test_*.py"` | All pass, including new `test_hitl_visual_assets_approve.py` (`approve` → `force_ask`; `audit`/`lint` → `allow`) |
| S8 | `python3 workflows/validate_workflows.py --json` | 2/2 valid, including the new optional `visual_assets_manifest` arg |
| S9 | `cd academy && pnpm run sync:resources && bash ../skills/cf-next-verify/scripts/verify-stack.sh . --coverage` | Green; `micro-lab-engine.ts` ≥ 95%; 21/21 skill traceability |
| S10 | `node skills/cf-visual-assets/scripts/audit-visual-assets.mjs --root academy --json` | exit `0` on the 6 committed dogfood images (3 pairs), every one with `c2pa.present: true` (or covered by the R1 fallback, §6.3) |
| S11 | `cd academy && pnpm run verify:map` | 12/12 courses at 375/768/1440; Course 11 renders `[data-testid="image-brief-lab"]` |
| S12 | `wc -c rules/AGENTS.md` | ≤ 10,240 B |
| S13 | `python3 hooks/verify_skills_lock.py --json` (from v3.3.0) | exit `0` after the lock is regenerated with `cf-visual-assets` |

---

## 2. System Architecture

### 2.1 Component Diagram
```mermaid
flowchart LR
  TJ["design/tokens.json (v3.3.0 bridge output)"] --> SFT["style-from-tokens.mjs"]
  BR["design/assets/briefs/*.brief.json"] --> LINT["lint-image-brief.mjs"]
  CAP["resources/model-capabilities.json (dated, pinned)"] --> LINT
  BR --> B2P["brief-to-prompt.mjs"]
  SFT -->|"[Style] block"| B2P
  B2P -->|"prompt.txt + argv JSON (printed only)"| GA["gemini-api image (Gemini API plugin, human or agent runs it)"]
  GA -->|"image file + -o json metadata"| REC["record-asset.mjs"]
  REC --> MAN["design/assets/assets.manifest.json"]
  HUM["Human (force_ask)"] -->|"record-asset.mjs approve"| MAN
  MAN --> AUD["audit-visual-assets.mjs"]
  CAP --> AUD
  HDR["image-headers.mjs (dims + C2PA probe)"] --> REC
  HDR --> AUD
  AUD --> QG["cf-qa-gate workflow / cf-qa-review / cf-website-factory"]
```

### 2.2 Sequence: Brief → Generate → Record → Approve → Gate
```mermaid
sequenceDiagram
  participant Dev as Human / cf-frontend
  participant L as lint-image-brief
  participant P as brief-to-prompt
  participant G as gemini-api (plugin)
  participant R as record-asset
  participant H as hitl-gate.py
  participant A as audit-visual-assets
  Dev->>L: --brief hero.brief.json
  L-->>Dev: PASS / findings (exit 0/1/2)
  Dev->>P: --brief hero.brief.json --tokens design/tokens.json
  P-->>Dev: prompt.txt + argv[] (no execution)
  Dev->>G: gemini-api image --stdin ... -o json < prompt.txt
  G-->>Dev: image file + {path, mime_type, response_id}
  Dev->>R: ingest --brief ... --file ... --cli-json out.json
  R-->>Dev: manifest entry (sha256, dims, c2pa.present)
  Dev->>H: record-asset.mjs approve --id hero --by "Ralph"
  H-->>Dev: force_ask (human must confirm)
  Dev->>A: --root . --json
  A-->>Dev: PASS or FAIL (codes)
```

---

## 3. Contracts & Validation Schemas

All scripts: Node ≥ 18 built-ins only, plain-JS runtime validation in `brief-schema.mjs` (same `parseArgs` style as `cf-design-tokens`), `--json` output, exit codes **0 PASS / 1 FAIL / 2 CONFIG_ERROR**. Unknown flags → exit 2. Every path argument must realpath inside `--root` (default `process.cwd()`), otherwise `PATH_OUTSIDE_ROOT` (exit 2). JSON inputs are capped at 256 KB. Image reads are capped at 50 MB (`FILE_TOO_LARGE`, exit 2). No `child_process`, no network modules: a test greps for `child_process|node:http|node:https|fetch(` in `scripts/*.mjs` (excluding tests) and fails if any are found.

### 3.1 `resources/model-capabilities.json` (Task 0, pinned and dated)
```jsonc
{
  "version": 1,
  "verifiedAt": "2026-12-06",            // Task 0 re-verifies against the docs
  "source": "https://ai.google.dev/gemini-api/docs/image-generation",
  "leadVerbs": ["Create","Generate","Render","Photograph","Illustrate","Design","Edit","Replace","Remove","Add","Combine","Transform","Restyle","Visualize","Search","Translate"],
  "humanLitTags": ["real-person","logo-trademark","grounded-claim","localized-copy","hero"],
  "sizeBudgetsKB": { "hero": 400, "inline": 200, "og": 300, "marketing": 600, "decorative": 150 },
  "models": {
    "gemini-nano-banana-2.1": {
      "maxReferences": 14,
      "aspectRatios": ["1:1","1:4","1:8","2:3","3:2","3:4","4:1","4:3","4:5","5:4","8:1","9:16","16:9","21:9"],
      "imageSizes": ["1K","2K","4K"],          // Task 0 confirms whether 512 is supported
      "outputDimensions": { "16:9": { "1K": [1376,768], "2K": [2752,1536], "4K": [5504,3072] }, "...": {} },
      "c2paEmbedded": "unverified"             // Task 0 probe → true | false (see §6.3)
    },
    "gemini-3.1-flash-lite-image": { "...": "..." },
    "gemini-3-pro-image": { "...": "..." }
  }
}
```
- `outputDimensions` must be **complete** for every listed ratio × size (validated in a test). The named ratio is not exact (16:9 → 1376×768). So the dimension gate compares against this table, never a computed ratio.
- `c2paEmbedded ∈ {true, false, "unverified"}`. `"unverified"` makes the audit fail closed for that model (`C2PA_POLICY_UNVERIFIED`).

### 3.2 `ImageBrief` (`resources/image-brief.schema.json` + `scripts/brief-schema.mjs`)
```ts
type Bcp47 = string;                       // /^[a-z]{2,3}(-[A-Z]{2})?$/
type RelPath = string;                     // POSIX, inside root, no "..", no absolute
interface BriefBase {
  version: 1;
  id: string;                              // /^[a-z0-9-]{3,64}$/, unique within manifest
  operation: "generate" | "reference-composite" | "edit" | "grounded" | "typographic";
  intent: {
    verb: string;                          // first word of the composed prompt
    subject: string;                       // 3..400 chars
    action?: string; location?: string; composition?: string; style?: string; // ≤ 400 chars each
  };
  creativeDirection?: { lighting?: string; camera?: string; lens?: string; colorGrade?: string; materials?: string[] /* ≤ 8 */ };
  text?: { content: string /* 1..120 */; font: string; language: Bcp47; placement?: string }[]; // ≤ 6
  localize?: Bcp47[];                      // ≤ 10
  styleFromTokens?: boolean;               // default false
  output: { model: keyof Capabilities["models"]; aspectRatio: string; imageSize: string;
            mimeType: "image/png" | "image/jpeg" | "image/webp"; path: RelPath };
  usage: { placement: "hero" | "inline" | "og" | "marketing" | "decorative";
           alt: string;                    // 1..250; MUST be "" when placement === "decorative"
           renderWidth?: number; renderHeight?: number };
  tags: ("real-person" | "logo-trademark" | "grounded-claim" | "localized-copy" | "hero")[];
}
type ImageBrief =
  | (BriefBase & { operation: "generate" })
  | (BriefBase & { operation: "reference-composite"; references: { path: RelPath; label: string; role: string }[] /* 1..14 */; relationship: string })
  | (BriefBase & { operation: "edit"; baseImage: RelPath; preserve: string[] /* ≥1 */; change: string[] /* ≥1 */; references?: { path: RelPath; label: string; role: string }[] })
  | (BriefBase & { operation: "grounded"; grounding: { search: string; analysis: string } })
  | (BriefBase & { operation: "typographic"; text: NonNullable<BriefBase["text"]> /* ≥1 */ });
```
**Exported functions (Task 0 interface, `brief-schema.mjs`):** `loadCapabilities(path?)`, `validateBrief(obj, caps) → { ok, errors: Finding[] }`, `LINT_RULES` (ordered rule table), `canonicalJson(obj)` (sorted keys, `\n`-terminated), `sha256Hex(bufOrString)`.

`Finding = { code: string; severity: "error" | "warning"; path: string /* JSON pointer */; message: string }`.

### 3.3 `lint-image-brief.mjs`
```
node lint-image-brief.mjs --brief <file.brief.json> [--brief ...] [--capabilities <json>] [--strict] [--root <dir>] [--json]
node lint-image-brief.mjs --dir design/assets/briefs [--strict] [--json]
```
| Code | Severity | Rule |
|---|---|---|
| `BRIEF_SCHEMA_INVALID` | error | Fails §3.2 shape or bounds |
| `UNKNOWN_MODEL` | error | `output.model` not in capabilities |
| `UNSUPPORTED_ASPECT_RATIO` / `UNSUPPORTED_IMAGE_SIZE` | error | Not in that model's lists |
| `TOO_MANY_REFERENCES` | error | `references.length > maxReferences` (counting `baseImage` for `edit`) |
| `EDIT_MISSING_PRESERVE` / `EDIT_MISSING_BASE` | error | `edit` without `preserve[]` / `baseImage` |
| `REFERENCE_NOT_FOUND` | error | A referenced or base path doesn't exist |
| `UNQUOTED_ONIMAGE_TEXT` | error | Any `intent.*` or `creativeDirection.*` string matches `/\b(reads|says|spells|spelling|titled|labell?ed|captioned)\s+(?!["“'])\S/i` (on-image text must go in `text[]`, which the composer quotes automatically) |
| `TAG_REQUIRED` | error | `placement:"hero"` without `hero` tag · `grounded` without `grounded-claim` · non-empty `localize` without `localized-copy` |
| `DECORATIVE_ALT_NOT_EMPTY` / `MISSING_ALT` | error | Alt rules from §3.2 |
| `NEGATIVE_FRAMING` | warning | `/\b(no|without|don'?t|do not|never|avoid|exclude)\b/i` in `intent.*` or `creativeDirection.*` (never in `edit.change[]`, where "Remove the …" is legitimate) |
| `WEAK_LEAD_VERB` | warning | `intent.verb` not in `leadVerbs` (case-insensitive) |
| `TAG_SOUP` | warning | Any single field with ≥ 4 comma-separated segments whose mean length ≤ 3 words |
| `QUALITY_TAG_ONLY` | warning | Contains `4k|8k|hyper-?realistic|masterpiece|trending on|best quality|ultra detailed` |

`--strict` turns warnings into errors. Findings are sorted by `(file, path, code)`. The rule table (`id`, regex source, flags, severity) is also exported as **`resources/brief-lint-rules.json`**. That file is the single source the Academy engine copies (parity, §5.2).

### 3.4 `brief-to-prompt.mjs`
```
node brief-to-prompt.mjs --brief <file> [--tokens design/tokens.json] [--out-dir <dir>] [--json]
```
- Runs the linter first, with **errors only** (exit 1 if any).
- Composition order (fixed; segments joined by `" "`, each ending with `.`):
  - `generate`: `verb subject` · `action` · `location` · `composition` · `style` · creativeDirection (lighting → camera → lens → colorGrade → materials) · text · tokenStyle
  - `reference-composite`: `Using <label> (<role>)…` per ref · `relationship` · then the `generate` order from `intent`
  - `edit`: `verb` + `change[]` joined by `; ` · `Keep exactly the same: <preserve[] joined by ", ">.`
  - `grounded`: `Search: <search>.` · `Then <analysis>.` · `Visualize: <subject…>`
  - `typographic`: the scene first, then each text line as `Render the text "<content>" in <font>[, <placement>].`, then `Then translate the text into <localize names>.` when present
- `tokenStyle` (only when `styleFromTokens: true`) comes from `style-from-tokens.mjs` (§3.5).
- Outputs:
  - `<out-dir>/<id>.prompt.txt`
  - stdout JSON `{ id, promptSha256, prompt, argv }`, where `argv = ["gemini-api","image","--stdin","-m",model,"--aspect-ratio",ar,"--image-size",size, ...["-i",path] per reference/baseImage, "--out", output.path, "-o","json"]`
  - It **never** runs `argv` and never builds a shell string. The SKILL.md runbook pipes `prompt.txt` via `--stdin`.

### 3.5 `style-from-tokens.mjs`
```
node style-from-tokens.mjs --tokens design/tokens.json [--mode light|dark] [--json]
```
- Reads `semantic.{background,primary,accent,foreground}` and optional `component.imagery.{mood,materials,lighting}` (a new optional, additive token group). Resolves aliases to hex through the existing `cf-design-tokens` resolver (imported, not copied).
- Output: one sentence, `Color palette anchored on <name> <hex>, … ; mood: …; materials: …; lighting: ….` Deterministic and ≤ 300 chars, truncated at a segment boundary.
- Missing tokens file → exit 2 `TOKENS_NOT_FOUND`. Missing semantic keys → skipped silently. Zero usable keys → exit 1 `NO_STYLE_TOKENS`.

### 3.6 `image-headers.mjs` (shared library, no CLI)
- `readImageInfo(buf) → { mime, width, height, c2pa: { present: boolean, container: "png-caBX" | "jpeg-app11-jumbf" | "webp-c2pa-chunk" | "xmp-provenance" | null } }`
  - **PNG:** IHDR for dimensions; walks all chunks (CRC not verified); `caBX` chunk → present.
  - **JPEG:** walks segments until SOS; SOF0/1/2 for dimensions; APP11 (`0xFFEB`) whose payload contains `jumb` and the label `c2pa` → present.
  - **WebP:** RIFF; dimensions from `VP8 `/`VP8L`/`VP8X`; a `C2PA` chunk → present.
  - **All formats:** an XMP packet containing `c2pa:` or `dcterms:provenance` → `xmp-provenance`.
  - Unknown format → throws `UNSUPPORTED_IMAGE_FORMAT`.
- Pure functions over a `Buffer`. Tests build synthetic minimal files byte by byte (no binary blobs except the 6 dogfood images).

### 3.7 `record-asset.mjs`
```
node record-asset.mjs ingest  --file <img> --origin ai    --brief <brief.json> --cli-json <gemini -o json output> [--derived-from <id>] [--now <ISO>] [--manifest <path>]
node record-asset.mjs ingest  --file <img> --origin human --author "<name>" --alt "<text>" --placement <p> [--id <id>]
node record-asset.mjs ingest  --file <img> --origin stock --license "<spdx-or-text>" --source-url <https://…> --alt "<text>" --placement <p> [--id <id>]
node record-asset.mjs approve --id <id> --by "<human name>" [--note "<text>"] [--now <ISO>]
node record-asset.mjs remove  --id <id>
```
Manifest (`design/assets/assets.manifest.json`, canonical JSON, entries sorted by `id`):
```ts
interface Manifest { version: 1; assets: AssetEntry[] /* ≤ 2000 */ }
interface AssetEntry {
  id: string; path: RelPath; origin: "ai" | "human" | "stock";
  sha256: string; bytes: number; mime: string; width: number; height: number;
  placement: "hero" | "inline" | "og" | "marketing" | "decorative"; alt: string;
  tags: string[];
  c2pa: { present: boolean; container: string | null; atIngest: boolean };
  // origin === "ai"
  model?: string; responseId?: string; briefPath?: RelPath; briefSha256?: string; promptSha256?: string;
  generatedAt?: string;                      // ISO-8601; --now overrides it for deterministic tests
  derivedFrom?: string;                      // id of the AI original (e.g. optimized derivative)
  // origin === "human" | "stock"
  author?: string; license?: string; sourceUrl?: string;
  approval?: { approvedBy: string; approvedAt: string; note?: string; briefSha256AtApproval?: string; sha256AtApproval: string };
}
```
- `ingest` is idempotent per `id`. Re-ingesting **clears `approval`** if `sha256` changed, so changed bytes need a fresh sign-off.
- `--cli-json` is validated: `{ path, mime_type, response_id }` must exist, and `path` must equal `--file` after realpath.
- `approve` writes `sha256AtApproval`. It refuses (`APPROVE_NOT_NEEDED`, exit 1) when the entry has no human-review tag, to keep sign-offs meaningful.
- Writes are atomic: temp file + `rename`.

### 3.8 `audit-visual-assets.mjs`
```
node audit-visual-assets.mjs [--root .] [--manifest design/assets/assets.manifest.json] [--scan public,src/assets,design/assets/out] [--capabilities <json>] [--strict] [--json]
```
- No manifest and no image files in the scan dirs → exit 0 `NO_ASSETS` (opt-in gate). Images present but no manifest → exit 1 `UNMANIFESTED_ASSET` per file.
- Scanned extensions: `.png .jpg .jpeg .webp`. Up to 5,000 files; past that, exit 2 `SCAN_LIMIT`. Ignores `node_modules`, `.next`, `dist`, `.git`.

| Code | Severity | Condition |
|---|---|---|
| `UNMANIFESTED_ASSET` | error | Image in the scan dirs whose path isn't in the manifest |
| `MANIFEST_FILE_MISSING` | error | Manifest entry whose file doesn't exist |
| `HASH_MISMATCH` | error | Current sha256 ≠ manifest (file changed after recording; re-ingest it) |
| `BRIEF_MISSING` / `BRIEF_HASH_MISMATCH` | error | `ai` entry whose brief is missing or edited after generation |
| `C2PA_MISSING` | error | `ai` entry (including `derivedFrom`) with no C2PA marker, where the model's `c2paEmbedded === true` **or** `c2pa.atIngest === true` |
| `C2PA_POLICY_UNVERIFIED` | error | `ai` entry whose model has `c2paEmbedded: "unverified"` |
| `APPROVAL_REQUIRED` | error | Any tag in `humanLitTags`, and `approval` is missing or `sha256AtApproval ≠ sha256` |
| `DIMENSION_MISMATCH` | error | `ai` original (no `derivedFrom`) whose `[width,height]` ≠ `outputDimensions[ar][size]`; or `usage.renderWidth/Height` ratio differs from the file ratio by > 1% |
| `MISSING_ALT` | error | Non-decorative entry with empty alt; decorative entry with non-empty alt → `DECORATIVE_ALT_NOT_EMPTY` |
| `LICENSE_MISSING` | error | `stock` without `license` + `sourceUrl`; `human` without `author` |
| `SIZE_BUDGET_EXCEEDED` | warning | `bytes > sizeBudgetsKB[placement] * 1024` |

Output: `{ verdict: "PASS" | "FAIL", counts: { assets, errors, warnings }, findings: Finding[] }`. Sorted and deterministic.

### 3.9 `cf-qa-gate` Workflow Extension
- New optional arg `visual_assets_manifest: str | None = None`. When it's set, or when `design/assets/assets.manifest.json` exists, the gate runs `audit-visual-assets.mjs --json` through `call_tool` (`run_command`). A `FAIL` verdict adds a `BLOCK` reason.
- `workflows/validate_workflows.py` schema updated to match.

### 3.10 HITL Gate Extension (`hooks/hitl-gate.py`, Human-Lit)
- New rule: a command line matching `record-asset\.mjs\s+approve\b` → `force_ask`, reason `"Human sign-off for a Human-Lit visual asset — confirm you reviewed the image."`
- `ingest`, `remove`, `lint-image-brief`, `brief-to-prompt` and `audit-visual-assets` → unchanged (`allow`).
- Direct file edits to `design/assets/assets.manifest.json` through `write_file`/`edit_file` → `force_ask`. This stops an agent from hand-writing an `approval` block.

---

## 4. Database & State Changes
- No database. New repo-local, git-tracked state for projects that adopt the skill:
  - `design/assets/briefs/*.brief.json`
  - `design/assets/prompts/*.prompt.txt` (generated, committed for reproducibility)
  - `design/assets/assets.manifest.json`
- Plugin resources (new): `skills/cf-visual-assets/resources/{model-capabilities.json, image-brief.schema.json, brief-lint-rules.json, brief.template.json}`.
- Academy (new): `academy/design/assets/{briefs/, prompts/, assets.manifest.json}` for the dogfood images, and `academy/public/media/creative-direction/*.{jpg,png}`.
- Backward compatibility: purely additive. `component.imagery.*` is an optional new token group; `generate-tokens.mjs` ignores unknown component groups (asserted in a test).

---

## 5. UI/UX & Accessibility — Academy Course 11 `creative-direction`

### 5.1 Course Bundle `academy/content/courses/creative-direction/course.json`
- `number: 11`, `level: "all-levels"`, `estimatedMinutes: 75`, `threeScenePreset: "harness-constellation"`, `accentTone: "violet"`, tags `["nano-banana","image-generation","provenance","cf-visual-assets"]`.
- `illustration`: a dogfood hero image (pair 1, "after") with alt text.
- `video`: `provider: "mp4"`, `/media/creative-direction-explainer.mp4` (24 s, 720p, H.264 `+faststart`, poster, 4 chapters), rendered through the existing `product-video-studio` Remotion pipeline (ADR-0009 pattern).
- **Steps (7):**
  1. Edit, don't re-roll
  2. Anatomy of a prompt (the 5-part formula)
  3. Directing with references
  4. Edits that keep things fixed (preserve lists)
  5. Typography & localization (text first)
  6. Creative-director vocabulary (lighting, lens, film stock, materials)
  7. Shipping responsibly (manifest, C2PA/SynthID, human sign-off, `audit-visual-assets`)

  Each step has ELI5 + Pro blocks. Steps 2, 4 and 7 set `promptId`.
- **Prompt cards (6):** `nb-generate`, `nb-reference-composite`, `nb-edit-preserve`, `nb-grounded`, `nb-typographic-localize`, `cf-visual-assets-ship` (the brief → lint → generate → record → audit runbook). Each uses `PromptVariableSchema` variables.
- **Before/after pairs (3):** shown in steps 1, 4 and 5 as two `<img>` elements with explicit `width`/`height`:
  1. generate → conversational edit
  2. edit with a preserve list
  3. typographic + Spanish localization

  Every image is recorded in `academy/design/assets/assets.manifest.json`. Captions say "AI-generated with Nano Banana · C2PA + SynthID".

### 5.2 New Micro-Lab Kind `image-brief-lab` (Task 0 adds it to `MicroLabSchema`)
```ts
export const ImageBriefLabSchema = z.object({
  kind: z.literal("image-brief-lab"),
  id: z.string().regex(/^[a-z0-9-]+$/),
  title: z.string().min(1).max(120),
  instructions: z.string().min(1).max(600),
  anatomy: z.object({
    fragments: z.array(z.object({
      id: z.string().regex(/^[a-z0-9-]+$/),
      text: z.string().min(1).max(200),
      slot: z.enum(["subject","action","location","composition","style"]),
    })).min(5).max(12),
  }),
  rewrite: z.object({
    seeds: z.array(z.object({ id: z.string(), text: z.string().min(1).max(400) })).min(1).max(5),
  }),
  signoff: z.object({
    cases: z.array(z.object({
      id: z.string(), description: z.string().min(1).max(240),
      tags: z.array(z.enum(["real-person","logo-trademark","grounded-claim","localized-copy","hero"])),
      expected: z.enum(["lights-out","human-lit"]),
    })).min(3).max(8),
  }).refine((s) => s.cases.every((c) => (c.tags.length > 0) === (c.expected === "human-lit")),
    { message: "expected must be human-lit iff tags non-empty" }),
});
```
- **Engine** (`micro-lab-engine.ts`, pure, deterministic):
  - `scoreAnatomy(fragments, answers) → { correct, total, perFragment }`
  - `lintBriefText(text, rules) → Finding[]`: applies the `NEGATIVE_FRAMING`, `WEAK_LEAD_VERB`, `TAG_SOUP`, `QUALITY_TAG_ONLY` and `UNQUOTED_ONIMAGE_TEXT` rules to free text, with rules loaded from `academy/src/data/brief-lint-rules.json` (a byte-for-byte copy of the plugin resource)
  - `scoreSignoff(cases, answers)`
  - **Parity:** `academy/tests/fixtures/brief-lint-golden.json` is a copy of the plugin golden file. Both the Node and Vitest suites must produce identical findings for it. A byte-equality test compares the two rule files.
- **Component** (`InteractiveMicroLab.tsx` new branch), three rounds in tabs:
  - **Anatomy:** each fragment gets a native `<select>` (no drag and drop, so it's keyboard-first)
  - **Rewrite:** a `<textarea>` with `<label>`; findings in an `aria-live="polite"` list, each with its code and a fix hint
  - **Sign-off:** a radio group per case
  - Score summary; completion persists to `completedLabIds` (existing store).
- **States:** content is static and Zod-validated at build time. Invalid lab JSON fails `sync:resources`. If `microLab` is missing, the existing "lab unavailable" empty state shows. No runtime fetch, so there's no loading or error-retry state (same rule as Course 10 `design-contracts`).
- **Tokens and accessibility:** only existing theme classes, no new colours. Visible `:focus-visible` rings. Contrast ≥ 4.5:1 is inherited from tokens. Images keep `width`/`height` (no layout shift). `prefers-reduced-motion` is respected for tab transitions. Responsive: tabs stack vertically at 375 px; anatomy is a single column at 375, two columns at 768+.

### 5.3 `data-testid` Contract (added to `.memory/feature-map.md` §2 Curriculum Studio)
`image-brief-lab`, `image-brief-lab-tab-{anatomy|rewrite|signoff}`, `image-brief-lab-fragment-<fragmentId>`, `image-brief-lab-rewrite-input`, `image-brief-lab-findings`, `image-brief-lab-signoff-<caseId>`, `image-brief-lab-score`, `course-before-after-<pairId>`.
**Golden Happy Path addition:** open Course 11 → the video plays its poster → complete Anatomy (5/5) → paste the seed "A busy street with no cars, 4k" → see `NEGATIVE_FRAMING` + `QUALITY_TAG_ONLY` → rewrite until zero findings → finish Sign-off → the lab shows as completed after reload.

`FourDomainShowcase.tsx` label → `21/21 Skills Mapped`.

---

## 6. Security, Scalability & Testing Checklist

### 6.1 Security
- No secrets or network calls in the plugin (grep test, §3). Gemini auth stays inside the Gemini API plugin.
- Every path is realpath-checked inside root. JSON ≤ 256 KB, images ≤ 50 MB, scan ≤ 5,000 files. Regexes are linear (no nested quantifiers; checked against a 10 KB adversarial string in < 50 ms).
- `brief-to-prompt` emits argv as JSON data, never a shell string. Prompts reach the CLI via `--stdin`.
- Sign-off integrity: `approve` and direct manifest edits are `force_ask` (§3.10). Changed bytes invalidate approval (`sha256AtApproval`).
- Content policy: dogfood images contain no people, likenesses, logos or trademarks. The Academy shows no user-generated images.

### 6.2 Tests (deterministic, no network, injected `--now`)
- `skills/cf-visual-assets/scripts/`:
  - `brief-schema.test.mjs`: accept/reject per operation; capabilities completeness (every ratio × size has dimensions)
  - `lint-image-brief.test.mjs`: golden table; `--strict`; ReDoS timing
  - `brief-to-prompt.test.mjs`: goldens; no-exec grep
  - `style-from-tokens.test.mjs`
  - `image-headers.test.mjs`: synthetic PNG/JPEG/WebP with and without C2PA; truncated and corrupt inputs
  - `record-asset.test.mjs`: idempotency; approval cleared on sha change; `APPROVE_NOT_NEEDED`; atomic write
  - `audit-visual-assets.test.mjs`: all §3.8 codes; S5/S6 fixture trees built in `before()` from synthetic bytes
- `hooks/test_hitl_visual_assets_approve.py`: `approve` → `force_ask`; manifest `write_file` → `force_ask`; `audit`/`lint` → `allow`.
- `academy/tests/creative-direction.test.tsx`:
  - schema accept/reject, including the sign-off refine
  - engine goldens and rule-file byte parity
  - component keyboard path (Tab/Arrow/Enter through all three rounds)
  - `aria-live` content
  - completion persistence
  - 21/21 traceability (the existing test's minimum count is raised to `21`)

### 6.3 Risks & Fallbacks
| # | Risk | Mitigation |
|---|---|---|
| R1 | Gemini API output bytes may **not** carry an embedded C2PA manifest (SynthID is pixel-level only) | **Task 0 probe:** generate one JPEG and one PNG per pinned model through `gemini-api image` (human-approved spend) and run `readImageInfo`. Set `c2paEmbedded` to `true`/`false` per model, with `verifiedAt`. If `false`: the gate still fails whenever `atIngest === true` and the marker later disappears (catches stripping), and ADR-0011 records the gap. `"unverified"` never ships. |
| R2 | Model ids or limits change (the guide lists Nano Banana 2 = `gemini-3.1-flash-image`; the docs now show 2.1) | Dated `model-capabilities.json`; `UNKNOWN_MODEL` is a hard error; a quarterly `/schedule` hygiene loop (read-only) can diff it against the docs |
| R3 | Optimizers strip metadata on derivatives | `derivedFrom` entries are checked for C2PA like originals. SKILL.md documents that derivatives must keep metadata, or ship the original. |
| R4 | Overlap with v3.3.0 files (`cf-qa-gate`, `skills-lock.json`, `AGENTS.md`) | Hard sequencing: this spec starts only after v3.3.0 is merged; Task 0 rebases on it |

---

## 7. Selective Autonomy & Verification Oracles
| Task | Mode | Why | Oracle |
|---|---|---|---|
| Brief schema, linter, composer, style bridge | Lights-Out | Pure functions with golden fixtures | S1–S4 |
| Image headers, record, audit | Lights-Out | Synthetic-byte fixtures | S1, S5, S6 |
| `hitl-gate.py` rule + manifest write guard | **Human-Lit** | Security hook (sign-off integrity) | S7 + `cf-reviewer` |
| `cf-qa-gate` workflow arg | Lights-Out | Schema-validated | S8 |
| Task 0 capability pinning + C2PA probe | **Human-Lit** | API spend; sets security policy | Docs citation + probe log in ADR-0011 |
| Course 11 JSON, engine, component, tests | Lights-Out | Zod + Vitest + verify:map | S9, S11 |
| Dogfood image generation + explainer render | **Human-Lit** | API spend; content judgement; `hero` tag → approval | S10 |
| `AGENTS.md` line, `plugin.json`, skills lock | **Human-Lit** | Core contract | S12, S13 |

**Pre-merge command (sequential; don't run concurrently with `verify-stack.sh`, see handover §3):**
```bash
node --test --experimental-test-coverage skills/cf-visual-assets/scripts/*.test.mjs \
 && node --test skills/cf-*/scripts/*.test.mjs \
 && python3 -m unittest discover -s hooks -p "test_*.py" \
 && ruff check hooks/ sidecars/ workflows/ \
 && python3 workflows/validate_workflows.py --json \
 && python3 hooks/verify_skills_lock.py --json \
 && node skills/cf-visual-assets/scripts/audit-visual-assets.mjs --root academy --json \
 && (cd academy && pnpm run sync:resources && bash ../skills/cf-next-verify/scripts/verify-stack.sh . --coverage && pnpm audit --audit-level=high && pnpm run verify:map) \
 && wc -c rules/AGENTS.md
```
Then an independent `cf-reviewer` dual-axis eval (`cf-eval`), written to `.memory/qa-report.md`, verdict `SHIP`.

---

## 8. Atomic Task Breakdown (Task 0 + Non-Overlapping Partitions, ≤ 4 Concurrent Workers)

### Execution Order
1. **Task 0** (Coordinator, sequential, Human-Lit)
2. **P1–P4 in parallel** (≤ 4 workers)
3. **P5** (Human-Lit; needs P1 + P2 to record and gate the images)
4. **Coordinator Synthesis**

### File Ownership Matrix
| Task | Owns (may create/edit) | Must not touch |
|---|---|---|
| **Task 0 — Coordinator** | `.memory/decisions/0011-*.md` (probe results); `skills/cf-visual-assets/resources/{model-capabilities.json,image-brief.schema.json,brief-lint-rules.json,brief.template.json}`; `skills/cf-visual-assets/scripts/brief-schema.mjs` (+ `brief-schema.test.mjs`); `skills/cf-visual-assets/scripts/fixtures/brief-lint-golden.json`; `academy/src/lib/schemas.ts` (`ImageBriefLabSchema` + union entry); `academy/src/data/brief-lint-rules.json` + `academy/tests/fixtures/brief-lint-golden.json` (copies) | Every other script, hook, workflow, course |
| **P1 — `cf-backend` (Brief tooling)** | `skills/cf-visual-assets/SKILL.md`; `skills/cf-visual-assets/references/{nano-banana-prompting.md,creative-director-vocabulary.md}` (own summary + attribution); `scripts/{lint-image-brief,brief-to-prompt,style-from-tokens}.mjs` + tests; `scripts/fixtures/briefs/**` | `brief-schema.mjs`, resources/, P2 files, `academy/**`, hooks, workflows |
| **P2 — `cf-backend` (Asset ledger & gate)** | `scripts/{image-headers,record-asset,audit-visual-assets}.mjs` + tests; `scripts/fixtures/assets/**` (generated in tests; only README committed) | P1 files, resources/, `academy/**`, hooks, workflows |
| **P3 — Coordinator + `cf-reviewer` (Human-Lit)** | `hooks/hitl-gate.py`; `hooks/test_hitl_visual_assets_approve.py`; `workflows/cf-qa-gate/*`; `workflows/validate_workflows.py` | All skills/, `academy/**` |
| **P4 — `cf-frontend` + `cf-tester` (Academy)** | `academy/content/courses/creative-direction/course.json`; `academy/src/lib/micro-lab-engine.ts`; `academy/src/components/InteractiveMicroLab.tsx`; `academy/src/components/FourDomainShowcase.tsx` (label only); `academy/tests/creative-direction.test.tsx`; `academy/tests/schemas-and-prompts.test.ts` (traceability minimum → 21, title strings) | `schemas.ts`, data copies, generated manifests, `public/media/**`, all plugin files |
| **P5 — Coordinator (Human-Lit dogfood)** | `academy/public/media/creative-direction/*` (6 images); `academy/design/assets/{briefs,prompts}/**`; `academy/design/assets/assets.manifest.json` (written only through `record-asset.mjs`; `approve` with human confirm); `academy/public/media/creative-direction-explainer.mp4` + poster (rendered in `product-video-studio`) | Code files |
| **Coordinator Synthesis** | `skills/cf-website-factory/SKILL.md` (insert "Asset Brief" stage after tokens); `skills/cf-qa-review/SKILL.md` (asset gate line); `rules/AGENTS.md` (≤ 200 B under §5: "AI-generated images need a brief + `assets.manifest.json` entry and must pass `audit-visual-assets` before shipping."); `plugin.json` (3.4.0, description, 21 skills); `README.md`; `skills-lock.json` (regenerate); `.memory/{architecture,feature-map,tasks}.md`; runs `pnpm run sync:resources` | — |

### Rollback
- Everything is additive. Revert the v3.4.0 merge commit. Projects without `assets.manifest.json` or images in the scan dirs get `NO_ASSETS` → PASS, so adopting projects aren't affected if the gate is removed.
- The `hitl-gate.py` rule can be turned off on its own with the existing `CF_*` kill switch pattern (`CF_DISABLE_VISUAL_ASSET_GATE=1`, documented, defaults to off).

---

## 9. Stage 2 Senior Engineer Sign-Off
**Decisions recorded:**
- **D1** New 21st skill `cf-visual-assets` (user, 2026-12-06), not an extension of `cf-design-tokens`.
- **D2** Starts after v3.3.0 ships (user). `style-from-tokens` relies on the v3.3.0 bridge output.
- **D3** Dedicated Academy Course 11 (user). One `microLab` slot per course, so the three drills are rounds of a single `image-brief-lab`.
- **D4** The plugin never calls the model (A1); generation goes through the Gemini API plugin.
- **D5** C2PA presence check only, fail closed, with the R1 probe fallback (A2).
- **D6** Five human-review tags; approval is `force_ask` and tied to the file's hash (A3).
- **D7** Errors vs warnings, `--strict`, and the dated capabilities file (A4).
- **D8** Release v3.4.0 (renumbered 2026-12-06: Phase 3 = v3.2.0, DESIGN.md = v3.3.0); real dogfood images in Course 11 (A5).

**Checklist:**
- [x] Spec is self-contained with zero implicit assumptions.
- [x] Contracts include validation rules, bounds and explicit error codes (§3).
- [x] Task 0 + P1–P5 are disjoint, with no concurrent file overlap (§8).
- [x] Human-Lit tasks are flagged and gated (§7).
- [x] Senior engineer approval to lock: **Ralph — 2026-12-06 (locked)**
