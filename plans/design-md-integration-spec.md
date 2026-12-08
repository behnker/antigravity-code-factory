# Feature Spec: DESIGN.md Design Contracts — Translucent-Surface Contrast Gate, Design-Regression Gate, Skills Lock & Academy Course 10 (`code-factory` v3.3.0)

**Status:** Locked (Approved 2026-12-06 by Ralph). **Implementation starts after:** `v3.2.0` Phase 3 (`plans/code-factory-v3-2-phase3-spec.md`, Course 09, ADR-0013) merges. *(Renumbered 2026-12-06 to the current roadmap: Phase 3 = `v3.2.0` / Course 09; **this spec = `v3.3.0` / Course 10 `design-contracts`**; `cf-visual-assets` = `v3.4.0` / Course 11; Frontend Craft = `v3.5.0` / Course 12. Only numbering changed.)*
**Date:** 2026-12-06
**Research Input:** [`design-md-evaluation.md`](file:///Users/ralphb/.gemini/antigravity/brain/8c5d80c9-878c-4a22-8796-62b715d5a5d2/design-md-evaluation.md) (Stage 1 evaluation of `google-labs-code/design.md` @ `main`, CLI `@google/design.md@0.4.0`)
**Related ADR:** [`0010-design-md-contracts-and-pinned-upstream-adapter.md`](file:///Users/ralphb/Projects_Personal/Project_Antigravity/.memory/decisions/0010-design-md-contracts-and-pinned-upstream-adapter.md)
**Baseline:** `code-factory` v3.2.0 (Phase 3; 20 base skills, 10 courses `00–09`). Originally drafted against `main` @ `07e8ea5` (v3.1.0, 185/185 tests); Task 0 rebases onto the v3.2.0 merge commit.

---

## 1. Overview, Goals & Explicit Non-Goals

### 1.1 Problem Statement
1. **No place for design reasoning.** `design/tokens.json` holds the token values, but there's nowhere to write the *why*. Agents follow the values and drift on the intent.
2. **See-through surfaces aren't contrast-checked.** `generate-tokens.mjs` only compares solid hex pairs. Google's linter scores glass at **1.00:1** because it ignores what's behind the glass. Measured against its own gradient, the atmospheric-glass example's elevated glass comes out at **3.58:1** (worst point along the gradient) and its silver label at **2.90:1**. Both fail WCAG AA, and neither tool notices.
3. **Prose-only rules.** Blur, borders, shadows and gradient stops live only in prose. Nothing machine-checks them.
4. **No design-regression gate.** Design changes aren't checked during Stage 4 review.
5. **Unpinned skills.** Copied third-party skill content isn't hash-pinned. The upstream repo's own lock file has already drifted (it lists `opentui`, which isn't in the repo, and doesn't list two skills that are).

### 1.2 Goals
- **G1 Pinned upstream adapter:** reach `@google/design.md@0.4.0` through a pinned, out-of-repo cache. The plugin itself keeps **zero** runtime dependencies.
- **G2 Bridge:** convert `DESIGN.md` into our existing three-layer `design/tokens.json` (primitive / semantic / component, plus optional `dark.semantic`), with deterministic output.
- **G3 `x-cf-*` extension keys:** add `x-cf-backdrop`, `x-cf-elevation`, `x-cf-semantic` and `x-cf-dark`. The upstream parser keeps unknown keys, so files stay valid DESIGN.md.
- **G4 Blended-contrast gate:** check the worst-case contrast of translucent fills over every backdrop stop and over interpolated points between stops. Fail closed.
- **G5 Prose-literal lint:** every color literal in DESIGN.md prose must match a token.
- **G6 Design-regression gate:** add an optional design check to the `cf-qa-gate` workflow, driven by `design.md diff`.
- **G7 `skills-lock.json` + verifier:** hash-pin vendored skill content and fail on drift in either direction.
- **G8 Vendored references:** add three references with attribution. The skill count stays **20/20**.
- **G9 Academy Course 10 `design-contracts`:** 7 steps, 5 prompts, and a new `glass-contrast-lab` micro-lab.

### 1.3 Explicit Non-Goals
- Not reimplementing the DESIGN.md YAML parser, linter, diff or exporters (upstream owns these).
- No `ink` or `opentui`, and no terminal UI.
- No new top-level skill (we extend `cf-design-tokens`). No change to the 20-skill traceability count.
- No new npm or PyPI dependency in the plugin root or in `academy/` (`package.json` and `pnpm-lock.yaml` unchanged).
- No auth, database or server state in `academy/`. It stays stateless.
- No upstream PR during this phase (possible follow-up once G4 is stable).
- The Phase 3 items (`code-factory-lsp`, Mission Control MCP App, `agy -p` CI runner) are out of scope; they ship first as **v3.2.0** (ADR-0013).

### 1.4 Success Criteria (Machine Oracles)
| # | Oracle | Pass condition |
|---|---|---|
| S1 | `node --test skills/cf-design-tokens/scripts/*.test.mjs` | All pass; existing `tokens.test.mjs` unchanged and green |
| S2 | Fixture `atmospheric-glass.DESIGN.md` → bridge → `generate-tokens` | exit `1`, `COMPOSITE_CONTRAST_FAIL` for `glass-card-elevated` (min **3.58 ±0.02**) and `metric-label`-on-elevated (min **2.90 ±0.02**) |
| S3 | Fixture `atmospheric-glass.fixed.DESIGN.md` (fill `rgba(11,19,38,0.35)`) | exit `0`; white min **8.13 ±0.02**, silver min **6.60 ±0.02** |
| S4 | `validate-tokens.mjs --design-md` on the original fixture | exit `1`, at least 5 `UNTOKENIZED_PROSE_LITERAL` findings (gradient stops, `#E2E8F0`, rgba shadow) |
| S5 | `python3 -m unittest discover -s hooks -p "test_*.py"` | All pass, including new `test_verify_skills_lock.py` |
| S6 | `python3 hooks/verify_skills_lock.py --json` | exit `0` on the clean tree; exit `1` on a tampered fixture |
| S7 | `python3 workflows/validate_workflows.py --json` | 2/2 valid, including the new `design_md_base_ref` argument |
| S8 | `cd academy && pnpm run sync:resources && bash ../skills/cf-next-verify/scripts/verify-stack.sh . --coverage` | Green; `micro-lab-engine.ts` coverage ≥ 95% |
| S9 | `cd academy && pnpm run verify:map` | 11/11 (adds Course 10) at 375/768/1440 |
| S10 | `wc -c rules/AGENTS.md` | ≤ 10,240 B |
| S11 | Before/after compile of `resources/tokens.template.json` | Byte-identical CSS output (regression guard) |

---

## 2. System Architecture

### 2.1 Component Diagram
```mermaid
flowchart LR
  DM["DESIGN.md (repo root)"] --> AD["designmd-adapter.mjs"]
  AD -->|"dynamic import"| UP["@google/design.md@0.4.0 (pinned cache, out-of-repo)"]
  AD -->|"model JSON"| BR["design-bridge.mjs"]
  BR --> TJ["design/tokens.json (3-layer + x-cf-backdrop)"]
  TJ --> GT["generate-tokens.mjs (+ composite contrast)"]
  GT --> CSS["src/styles/tokens.css"]
  AD -->|"documentSections"| VT["validate-tokens.mjs --design-md"]
  AD -->|"diff JSON"| QG["cf-qa-gate workflow (design gate)"]
  SL["skills-lock.json"] --> VSL["hooks/verify_skills_lock.py"]
  VSL --> QG
```

### 2.2 Sequence: Authoring → Gate
```mermaid
sequenceDiagram
  participant Dev as Human / cf-frontend
  participant AD as designmd-adapter
  participant BR as design-bridge
  participant GT as generate-tokens
  participant QG as cf-qa-gate
  Dev->>AD: model --file DESIGN.md
  AD-->>Dev: ModelJSON (or exit 2 DESIGNMD_NOT_INSTALLED)
  Dev->>BR: --file DESIGN.md --out design/tokens.json
  BR->>AD: model (in-process)
  BR-->>Dev: tokens.json (deterministic, sorted keys)
  Dev->>GT: --config design/tokens.json
  GT-->>Dev: PASS or FAIL (COMPOSITE_CONTRAST_FAIL / MISSING_BACKDROP)
  QG->>AD: diff base:DESIGN.md head:DESIGN.md
  AD-->>QG: DesignDiffVerdict (BLOCK if regression)
```

### 2.3 Pinned Upstream Adapter (decision detail in ADR-0010)
- **Cache root:** `${CF_DESIGNMD_HOME:-${XDG_CACHE_HOME:-$HOME/.cache}/code-factory/designmd/0.4.0}`.
- **Pin:** `skills/cf-design-tokens/resources/designmd/package.json` (exact `"@google/design.md": "0.4.0"`) plus a committed `package-lock.json`. Setup copies both into the cache and runs `npm ci --prefix <cache> --ignore-scripts --no-audit --no-fund`. That pins every transitive dependency; upstream's own ranges (e.g. `zod ^3.24.0`) are caret ranges.
- **Integrity:** after setup, the adapter checks that `<cache>/package-lock.json` → `packages["node_modules/@google/design.md"].integrity` equals `sha512-7aNIv6hslxIZ9igXq1abbVu+ue/ft/oFMUrAuhzpVFijGr9v+l0CkkCBQsHozucNiZHIBS43XC6l8gYDZRys9Q==`. If not, exit `2` with `DESIGNMD_INTEGRITY_MISMATCH`.
- **Setup is human-approved:** `setup` installs a package, so the existing `PreToolUse` HITL gate must prompt for it. It never runs automatically from hooks.
- **Missing cache:** every subcommand except `setup` exits `2` with `DESIGNMD_NOT_INSTALLED` and prints the setup command. It never fetches anything silently from the network.

---

## 3. Contracts & Validation Schemas

All scripts use Node ≥ 18 built-ins only, plain-JS runtime validation (mirroring the existing `parseArgs` pattern), `--json` output, and the existing exit codes **0 PASS / 1 FAIL / 2 CONFIG_ERROR**. Unknown flags → exit 2.

### 3.1 `skills/cf-design-tokens/scripts/designmd-adapter.mjs`
```
node designmd-adapter.mjs setup
node designmd-adapter.mjs model  --file <DESIGN.md>
node designmd-adapter.mjs lint   --file <DESIGN.md>
node designmd-adapter.mjs diff   --base <old.md> --head <new.md>
node designmd-adapter.mjs export --file <DESIGN.md> --format css-tailwind|dtcg|css-vars
```
- `--file` must resolve inside `process.cwd()` (realpath check, same rule as `validate-tokens.mjs`); max 512 KB.
- `diff` and `export` spawn `<cache>/node_modules/.bin/design.md` with `execFile` (no shell), a **30,000 ms** timeout, and a 4 MB stdout cap.
- **Exported functions (Task 0 interface):** `loadUpstream({ home })`, `toModelJSON(lintReport)`, `normalizeDiff(upstreamDiff)`.

```ts
// ModelJSON — Maps become sorted plain objects
type ColorJSON = { hex: string; r: number; g: number; b: number; a: number };
type ModelJSON = {
  name: string | null;
  colors: Record<string, ColorJSON>;
  typography: Record<string, { fontFamily?: string; fontSizePx?: number; fontWeight?: number; lineHeight?: string|number; letterSpacing?: string }>;
  rounded: Record<string, string>;            // "1rem"
  spacing: Record<string, string | number>;
  components: Record<string, Record<string, ColorJSON | string | number>>;
  extensions: Record<`x-cf-${string}`, unknown>;   // from designSystem.unknownKeyValues, x-cf-* only
  sections: { heading: string; content: string }[];
  findings: { severity: "error"|"warning"|"info"; path?: string; message: string; rule?: string }[];
  summary: { errors: number; warnings: number; infos: number };
};

// DesignDiffVerdict
type DesignDiffVerdict = {
  verdict: "SHIP" | "BLOCK";
  regression: boolean;                 // upstream flag
  deltaErrors: number;                 // upstream findings.delta.errors
  removedTokens: string[];             // "colors.accent", ...
  modifiedTokens: string[];
  reasons: string[];                   // human-readable BLOCK reasons
};
// BLOCK iff regression === true OR deltaErrors > 0. Removed tokens alone are non-blocking warnings.
```

**Error codes (stderr JSON `{code, message}`):** `DESIGNMD_NOT_INSTALLED`, `DESIGNMD_INTEGRITY_MISMATCH`, `DESIGNMD_TIMEOUT`, `PATH_OUTSIDE_WORKSPACE`, `FILE_TOO_LARGE`, `UPSTREAM_PARSE_ERROR`.

### 3.2 `x-cf-*` Extension Keys (DESIGN.md front matter)
```yaml
x-cf-backdrop:
  kind: gradient            # gradient | solid | sampled-image
  stops: ["#1E3A8A", "#7E22CE", "#DB2777"]   # 1..12 OPAQUE colors (#RRGGBB)
x-cf-elevation:
  glass-standard: { blur: 20px, fill: "rgba(255,255,255,0.1)", border: "1px solid rgba(255,255,255,0.2)", shadow: "0 8px 32px 0 rgba(0,0,0,0.1)" }
  glass-elevated: { blur: 40px, fill: "rgba(255,255,255,0.2)", border: "1px solid rgba(255,255,255,0.2)", shadow: "0 8px 32px 0 rgba(0,0,0,0.1)" }
x-cf-semantic:              # optional explicit semantic mapping (overrides defaults in 3.3)
  muted-foreground: "{colors.on-surface-variant}"
x-cf-dark:                  # optional dark.semantic overrides
  background: "#0b1326"
```
**Validation rules (bridge, exit 1 `EXTENSION_INVALID`):**
- `stops`: 1–12 entries, each `^#[0-9A-Fa-f]{6}$`. `kind: solid` requires exactly 1 stop. `sampled-image` requires at least 2 stops (author supplies the darkest and lightest samples).
- `blur` matches `^\d{1,3}px$` (≤ 200). `fill` is a parseable color. `border` and `shadow` must not contain `;{}<>` or `url(` / `javascript:`. This reuses the existing CSS-injection guard.
- Any other `x-cf-*` key → warning `UNKNOWN_CF_EXTENSION` (non-blocking).
- The upstream `unknown-key` lint finding for `x-cf-*` keys is allowlisted. Every other upstream `error` blocks the bridge (exit 1 `UPSTREAM_LINT_ERROR`).

### 3.3 `skills/cf-design-tokens/scripts/design-bridge.mjs`
```
node design-bridge.mjs --file DESIGN.md --out design/tokens.json [--check]
```
`--check` exits `1` if `--out` differs from what would be generated (drift guard; nothing is written).

**Mapping (deterministic, keys sorted, 2-space JSON, trailing newline):**
| DESIGN.md | tokens.json |
|---|---|
| `colors.<n>` | `primitive.color.<n>` `{ $value: hex or rgba, $type: "color" }` |
| `typography.<n>` | `primitive.typography.<n>` (`$type: "typography"`) |
| `rounded.<n>` / `spacing.<n>` | `primitive.radius.<n>` / `primitive.spacing.<n>` (`$type: "dimension"`) |
| `components.<c>.<p>` | `component.<c>.<p>`; refs rewritten `{colors.x}` → `{primitive.color.x}`, etc. |
| default semantic aliases | `background←background‖surface`, `foreground←on-background‖on-surface`, `primary`, `primary-foreground←on-primary`, `surface←surface`, `surface-elevated←surface-container-high`, `card←surface-container`, `muted←surface-container`, `muted-foreground←on-surface-variant`, `border←outline-variant`, `ring←primary` (first existing source wins; missing → alias omitted) |
| `x-cf-semantic` | overrides default aliases |
| `x-cf-dark` | `dark.semantic` |
| `x-cf-backdrop` | `backdrop` (new top-level key) |
| `x-cf-elevation` | `component.elevation.<n>.{blur,fill,border,shadow}` |
| prose | not emitted (the bridge never invents tokens) |

### 3.4 `generate-tokens.mjs` Extensions (backward compatible)
- **New exports:** `parseColor(str) → {r,g,b,a}` (accepts `#RGB`, `#RRGGBB`, `#RRGGBBAA`, `rgb()`, `rgba()`; everything else throws), `compositeOver(fg, bgOpaque)`, `sampleBackdrop(stops, perSegment = 16)`, `checkCompositeContrast(componentMap, backdrop, typographyMap, opts)`.
- **When the check runs:** for every component with a `backgroundColor` where `a < 1` and a `textColor`. The effective background is the fill blended over every sampled backdrop color: each stop plus 16 linear sRGB steps per segment. If the text color itself is translucent, it's blended too. Result = the **minimum** ratio.
- **Threshold:** 4.5. Use 3.0 only when the component's resolved typography is `fontSizePx ≥ 24`, or `≥ 18.66` with `fontWeight ≥ 700`. Text-shadow earns no credit.
- **Fail closed:** a translucent fill with no `backdrop` → exit 1 `MISSING_BACKDROP`. A component with a translucent fill and no `textColor` is skipped. Add a `textColor` if you want it checked.
- **Labels on glass:** component pairs declared with `onSurface: "<component>"` (an `x-cf` component property) are checked against that component's blended background. In the fixture, `metric-label.onSurface: glass-card-elevated` produces the S2 silver failure.
- **No backdrop and no translucent fills → output identical to pre-v3.3.0 output (S11).** `--skip-contrast` skips both checks.
- **Report:** add `compositeResults: {component, minRatio, threshold, worstBackdropHex, pass}[]` to the `--json` output and the PASS line.

### 3.5 `validate-tokens.mjs --design-md <file>`
- Gets `sections` through the adapter (in-process). Scans the prose of all sections, including inline code but **excluding** fenced code blocks. Matches `#hex{3,4,6,8}` and `rgb[a]()` literals.
- Normalizes each literal (lowercase hex, rgba to canonical `r,g,b,a` with alpha rounded to 3 dp) and checks it against all values in `colors`, `components` and `x-cf-*`.
- A miss produces `UNTOKENIZED_PROSE_LITERAL {section, literal, line}` and exit 1.
- Per-line opt-out: `<!-- tokens-ignore-line -->`. A file-level opt-out is **not** supported for DESIGN.md.
- The existing `--dir` mode is unchanged. The two flags can be combined.

### 3.6 `cf-qa-gate` Workflow Extension
- `workflow.json` `args.properties` adds `"design_md_base_ref": {"type":"string","pattern":"^[A-Za-z0-9._/-]{1,100}$"}`, and `_ALLOWED_ARG_KEYS` gets the same key.
- If the key is set and `<target_dir>/DESIGN.md` exists, the workflow runs `git show <ref>:DESIGN.md` into a temp file. That call uses argv only, with the ref validated by the regex; no shell string building. Then it runs `designmd-adapter.mjs diff`. A `BLOCK` adds `DesignDiffVerdict.reasons` to `blocking_defects`.
- If the adapter returns `DESIGNMD_NOT_INSTALLED`, the workflow records a `non_blocking` note: "design gate skipped: adapter not installed". It never auto-installs.
- `outputSchema` is unchanged, so existing callers keep working.

### 3.7 `skills-lock.json` (plugin root) & `hooks/verify_skills_lock.py`
```json
{
  "version": 1,
  "algorithm": "sha256-tree-v1",
  "entries": {
    "typed-service-contracts": {
      "source": "google-labs-code/design.md", "sourcePath": ".agents/skills/typed-service-contracts/SKILL.md",
      "sourceCommit": "<sha recorded at vendoring>", "license": "Apache-2.0",
      "vendoredAs": "skills/cf-implement/references/typed-service-contracts.md", "sha256": "<hex>"
    }
  }
}
```
- **`sha256-tree-v1`:** for a file, `sha256(bytes)`; for a directory, `sha256` over `"<relpath>\0<sha256(file)>\n"` lines sorted by relpath. Line endings are hashed as-is.
- **Verifier (stdlib only):** `python3 hooks/verify_skills_lock.py [--root .] [--json]`
  - exit 1 `LOCK_HASH_MISMATCH` if a hash doesn't match
  - exit 1 `LOCK_MISSING_TARGET` if a lock entry points to a missing path
  - exit 1 `UNLOCKED_VENDORED_FILE` if any file under `skills/` whose first 5 lines contain `vendored-from:` has no lock entry
  - exit 1 `LICENSE_NOT_ALLOWED` if the license isn't in {MIT, Apache-2.0, BSD-2-Clause, BSD-3-Clause, ISC}
  - exit 2 if the lock file is malformed
- **`--update <entry>`** recomputes one hash. It's for human use and the HITL gate treats it as a write. It never runs inside hooks.

### 3.8 Vendored References (attribution header required)
Each file starts with `<!-- vendored-from: <repo>@<commit>:<path> | license: <SPDX> | adapted: <date> -->` followed by an "Adapted for Code Factory" note.
| Target | Source | License | Adaptation |
|---|---|---|---|
| `skills/cf-implement/references/typed-service-contracts.md` | google-labs-code/design.md | Apache-2.0 | Zod v4 alignment; link to Security Invariant §3.2 |
| `skills/cf-eval/references/tdd-red-green-evidence.md` | google-labs-code/design.md (`tdd`) | Apache-2.0 | Reframed as a trajectory oracle: red-run log precedes green-run log |
| `skills/cf-eval/references/agent-dx-cli-scale.md` | jpoehnelt/skills | MIT (verified via GitHub API 2026-12-06) | Adds an appendix scoring our 4 scripts as a baseline |

`cf-implement/SKILL.md`, `cf-eval/SKILL.md` and `agents/cf-backend.md` each get **one** link line. Total added always-on context is 0 bytes (these are on-demand references).

---

## 4. Database & State Changes
- **No database. No migrations.**
- New files: `design/tokens.json` (only in consumer repos that opt in, never in the plugin root), `skills-lock.json` (plugin root), and the adapter cache (outside the repo, user-scoped).
- **Academy:** `completedLabIds` in `localStorage` gains one possible ID (`design-contracts-glass-lab`). The persistence schema is unchanged.

---

## 5. UI/UX & Accessibility — Academy Course 10 `design-contracts`

### 5.1 Course Bundle `academy/content/courses/design-contracts/course.json`
- `number: 10`, `level: "intermediate"`, `estimatedMinutes: 55`, `accentTone` reuses an existing tone token (no new colors). `video` is omitted; the existing `VideoStage` empty state applies.
- **Steps (7):**
  1. Why design contracts: tokens are the values, prose is the reasoning
  2. Anatomy of DESIGN.md: section order, token types, `{refs}`
  3. Material 3 color roles decoded: `on-*`, `surface-container-*`, and why `primary == tertiary` is a smell
  4. **Spot the lie:** checking glass contrast over a gradient (links the micro-lab)
  5. Tokens vs prose: turning prose-only rules into `x-cf-*` tokens
  6. Diff as review: predicting `regression` before running the checker
  7. Supply-chain hygiene for skills: hunting `skills-lock.json` drift
- **Prompts (5):** `dc-prompt-author-design-md`, `dc-prompt-bridge-and-gate`, `dc-prompt-tokenize-prose`, `dc-prompt-design-diff-review`, `dc-prompt-agent-dx-score`. Each `skillRef` is `cf-design-tokens`, `cf-qa-review` or `cf-eval`.
- **Cross-link:** `vibe-website-factory` step 2 gains one `keyTakeaways` line pointing to Course 10. No other edits to that course.

### 5.2 New Micro-Lab Kind `glass-contrast-lab`
```ts
export const GlassContrastLabSchema = MicroLabBaseSchema.extend({
  kind: z.literal("glass-contrast-lab"),
  backdropStops: z.array(z.string().regex(HEX_COLOR_VALUE_RE)).min(1).max(6),
  textOptions: z.array(z.object({ id: Slug, label: z.string().min(1).max(60), hex: z.string().regex(HEX_COLOR_VALUE_RE) })).min(2).max(4),
  fillOptions: z.array(z.object({ id: Slug, label: z.string().min(1).max(60), hex: z.string().regex(HEX_COLOR_VALUE_RE) })).min(2).max(4),
  alphaMin: z.number().min(0).max(1).default(0.05),
  alphaMax: z.number().min(0).max(1).default(0.6),
  alphaStep: z.number().min(0.01).max(0.2).default(0.05),
  linterClaimRatio: z.number().min(1).max(21),   // 1.00, the naive linter figure, shown for contrast
  passThreshold: z.number().min(3).max(7).default(4.5),
}).refine(v => v.alphaMin < v.alphaMax, { message: "alphaMin must be < alphaMax" });
```
- **Engine** (`micro-lab-engine.ts`, pure, deterministic): `evaluateGlassContrast({stops, textHex, fillHex, alpha}) → { perStop: {hex, ratio}[], minRatio, worstStopHex, pass }`. It uses the **same math** as §3.4. Parity is enforced by a shared golden vector table in the tests.
- **Component behavior** (inside `InteractiveMicroLab.tsx`):
  - Radio groups for text and fill, plus an alpha range slider.
  - A row of per-stop swatches, each showing its ratio.
  - A "Linter says 1.00:1 vs. reality" comparison callout.
  - A Complete button that's enabled once the learner reaches `pass` with fill alpha ≥ 0.1.
- **States:** the lab is static and Zod-validated at build time. Invalid lab JSON fails `sync:resources` (build-time error), and Course 10 shows the existing "lab unavailable" empty state if `microLab` is absent. No runtime fetch, so there's no loading state.
- **Accessibility (WCAG 2.1 AA):**
  - Radios and slider are native inputs with `<label>`.
  - The slider has `aria-valuetext="alpha 0.20, minimum contrast 3.58 to 1"`.
  - Results are announced in an `aria-live="polite"` region.
  - Pass/fail is conveyed with an icon **and** text, never color alone.
  - All controls are keyboard-operable with `:focus-visible` rings from existing tokens.
  - Swatches have `aria-label` text with hex and ratio.
- **Layout:** swatch row uses a fixed-height grid (no layout shift). At 375px the controls stack and swatches wrap 3-per-row. 768 and 1440 follow the existing lab grid.

### 5.3 `data-testid` Contract (added to `.memory/feature-map.md` §2 Curriculum Studio)
`course-card-design-contracts`, `glass-lab-root`, `glass-lab-text-option-<id>`, `glass-lab-fill-option-<id>`, `glass-lab-alpha-slider`, `glass-lab-stop-<index>`, `glass-lab-min-ratio`, `glass-lab-linter-claim`, `glass-lab-complete`.
**Golden Happy Path:** open `/courses/design-contracts` → the lab loads with white text on a white fill at alpha 0.2 → `glass-lab-min-ratio` shows `3.58` and FAIL → select the ink fill → set alpha to 0.35 → the result shows `8.13` and PASS → click `glass-lab-complete` → the lab ID is persisted.

---

## 6. Security, Scalability & Testing Checklist
- **Input validation:** every CLI flag is runtime-validated; paths are realpath-confined to cwd; files are size-capped; extension keys are validated (§3.2); CSS injection guards are reused.
- **No shell interpolation:** `execFile`/`spawn` with argv arrays only (Node), and `subprocess.run([...], shell=False)` (Python). The git ref is regex-validated.
- **Timeouts:** upstream CLI spawn 30 s. `git show` 10 s. No network calls except the human-approved `setup` (`npm ci`).
- **Supply chain:** exact pin plus a committed lock file, an integrity check, `--ignore-scripts`, and `pnpm audit`/`npm audit --audit-level=high` on the cache during setup (High/Critical blocks setup). Upstream is Apache-2.0; its 9 dependencies are MIT/ISC (re-verified by `npm ls --all --json` license sweep at setup, recorded in the ADR).
- **Least privilege:** the adapter is read-only apart from writing to the cache during `setup`. The bridge writes only to `--out`. The verifier is read-only unless `--update` is passed.
- **Tests (deterministic, no clocks or randomness):**
  - `skills/cf-design-tokens/scripts/designmd.test.mjs`
    - adapter arg parsing, path confinement, `DESIGNMD_NOT_INSTALLED`, integrity mismatch
    - `toModelJSON` / `normalizeDiff` with **mocked upstream module** (the only mock boundary)
    - bridge mapping golden output, `--check` drift, `EXTENSION_INVALID` cases
    - `parseColor` matrix including invalid inputs
    - `compositeOver` and `sampleBackdrop` golden vectors
    - S2/S3 thresholds, `MISSING_BACKDROP`, large-text threshold, S11 byte-identity
    - prose-literal S4 and the ignore-line rule
  - Opt-in integration: `CF_DESIGNMD_INTEGRATION=1` runs the real upstream against both fixtures (CI-only, documented).
  - `hooks/test_verify_skills_lock.py`: clean pass, tamper → mismatch, missing target, unlocked vendored file, disallowed license, malformed JSON → 2, `--update` round-trip in a temp dir.
  - `workflows/` tests: arg validation accepts/rejects `design_md_base_ref`; diff BLOCK propagates into `blocking_defects` (adapter mocked); not-installed → non-blocking note.
  - `academy/tests/design-contracts.test.tsx`: schema accept/reject (including the `alphaMin ≥ alphaMax` refine), engine golden vectors (shared table with Node tests via a JSON fixture copied in Task 0), component keyboard path, `aria-live` text, completion persistence, and 20/20 skill traceability still passing.
- **Fixtures:** `skills/cf-design-tokens/scripts/fixtures/atmospheric-glass.DESIGN.md` (verbatim upstream copy plus an Apache-2.0 attribution header, plus `x-cf-backdrop`/`x-cf-elevation` and `onSurface`), and `atmospheric-glass.fixed.DESIGN.md`.

---

## 7. Selective Autonomy & Verification Oracles
| Task | Mode | Why | Oracle |
|---|---|---|---|
| Adapter `setup` execution (installs a package) | **Human-Lit** | Dependency install / supply chain | HITL prompt + integrity + audit |
| `skills-lock.json` initial hashes, license allowlist | **Human-Lit** | Supply-chain policy | S5, S6 + human review of lock diff |
| `cf-qa-gate` workflow edits | **Human-Lit** | Changes the ship/block contract | S7 + `cf-reviewer` |
| ADR-0010, `plugin.json` 3.3.0, `rules/AGENTS.md` line | **Human-Lit** | Architecture / always-on context | S10 + sign-off |
| Bridge, composite contrast, prose lint | Lights-Out | Crisp golden-vector oracles | S1–S4, S11 |
| Vendored references + attribution | Lights-Out | Text with a lock-verifier oracle | S6 |
| Course 10 JSON, micro-lab engine and component | Lights-Out | Zod + Vitest + verify:map | S8, S9 |

**Pre-merge command (sequential, per handover lesson):**
```bash
node --test skills/cf-design-tokens/scripts/*.test.mjs skills/cf-verify-map/scripts/test_run_verify_map.mjs skills/cf-threejs-craft/scripts/threejs.test.mjs skills/cf-geo-seo/scripts/geo-seo.test.mjs \
 && python3 -m unittest discover -s hooks -p "test_*.py" \
 && ruff check hooks/ sidecars/ workflows/ skills/cf-rewind/ \
 && python3 workflows/validate_workflows.py --json \
 && python3 hooks/verify_skills_lock.py --json \
 && (cd academy && pnpm run sync:resources && bash ../skills/cf-next-verify/scripts/verify-stack.sh . --coverage && pnpm audit --audit-level=high) \
 && (cd academy && pnpm run verify:map)
```
Then a decoupled `cf-reviewer` (`cf-eval` dual-axis) plus a `browser` pass at 375/768/1440 → `.memory/qa-report.md` SHIP/BLOCK.

---

## 8. Atomic Task Breakdown (Task 0 + Non-Overlapping Partitions, ≤ 4 Concurrent Workers)

### Execution Order
1. **Task 0** (Coordinator, sequential, Human-Lit)
2. **Parallel Wave:** P1 ∥ P2 ∥ P3 ∥ P4
3. **Coordinator Synthesis:** `pnpm run sync:resources` once; regenerate `skills-lock.json` hashes; bump versions
4. **Verification Wave:** P5 (`cf-tester`) → Stage 4 (`cf-reviewer` + `browser`)

### File Ownership Matrix
| Phase / Worker | Exclusive files (create/edit) | Forbidden |
|---|---|---|
| **Task 0 — Coordinator** | `.memory/decisions/0010-*.md`; `skills/cf-design-tokens/resources/designmd/{package.json,package-lock.json}` (lock generated via approved `setup` dry run); `skills/cf-design-tokens/scripts/fixtures/{atmospheric-glass,atmospheric-glass.fixed}.DESIGN.md`; `skills/cf-design-tokens/scripts/fixtures/composite-golden.json` (shared vectors); `academy/src/lib/schemas.ts` (`GlassContrastLabSchema` + union entry); `academy/tests/fixtures/composite-golden.json` (copy) | All scripts, hooks, workflows, courses |
| **P1 — `cf-backend` (Token Toolchain)** | `skills/cf-design-tokens/scripts/{designmd-adapter.mjs,design-bridge.mjs,generate-tokens.mjs,validate-tokens.mjs,designmd.test.mjs}` | `tokens.test.mjs` (must stay unchanged), `hooks/**`, `workflows/**`, `academy/**` |
| **P2 — `cf-backend` (Supply Chain & Gate)** | `hooks/{verify_skills_lock.py,test_verify_skills_lock.py}`; `workflows/cf-qa-gate/{workflow.json,workflow.py}`; `workflows/cf-qa-gate/test_*.py` (new or existing) | `skills-lock.json` (Coordinator), `skills/**`, `academy/**`, `hooks.json` |
| **P3 — Docs & References** | `skills/cf-implement/references/typed-service-contracts.md`; `skills/cf-eval/references/{tdd-red-green-evidence,agent-dx-cli-scale}.md`; one link line each in `skills/cf-implement/SKILL.md`, `skills/cf-eval/SKILL.md`, `agents/cf-backend.md`; `skills/cf-design-tokens/SKILL.md` (DESIGN.md workflow section); `skills/cf-qa-review/SKILL.md` (design-gate line) | Scripts, hooks, workflows, academy, `rules/**`, `plugin.json`, `README.md` |
| **P4 — `cf-frontend` (Academy)** | `academy/content/courses/design-contracts/course.json`; `academy/content/courses/vibe-website-factory/course.json` (one takeaway line); `academy/src/lib/micro-lab-engine.ts`; `academy/src/components/InteractiveMicroLab.tsx` | `academy/src/lib/schemas.ts`, `academy/tests/**`, generated manifests, all plugin files |
| **Coordinator Synthesis** | `skills-lock.json`; `plugin.json` (3.3.0, description); `README.md`; `rules/AGENTS.md` (≤ 200 B line under §5: "When `DESIGN.md` exists it is the design contract; translucent surfaces require `x-cf-backdrop`"); `.memory/{architecture,feature-map,tasks}.md`; runs `sync:resources` | — |
| **P5 — `cf-tester`** | `academy/tests/design-contracts.test.tsx` | All source (reports defects, doesn't fix silently) |
| **Stage 4 — `cf-reviewer` + `browser`** | `.memory/qa-report.md` | Everything else |

### Rollback
- Pre-merge: `cf-rewind --dry-run`, then restore. Post-merge: `git revert <sha>` back to the v3.2.0 merge commit.
- Runtime kill switches: omit `design_md_base_ref` (the design gate is opt-in); delete the adapter cache (every DESIGN.md feature degrades to exit 2 with guidance; existing tokens.json flows are untouched).

---

## 9. Stage 2 Senior Engineer Sign-Off
**Decisions locked by this spec (change any before approving):**
- **D1** Extend `cf-design-tokens` instead of adding a new skill (keeps 20/20 traceability and context economics).
- **D2** Reach upstream through a pinned, integrity-checked, out-of-repo cache installed by a human-approved `setup`. **Approving this spec approves adding `@google/design.md@0.4.0` under these constraints.**
- **D3** Academy delivery is a **standalone Course 10** rather than a module in Vibe Website Factory. Reason: `CourseSchema.microLab` is singular, and that course's slot is already taken by `website-factory-lab`.
- **D4** Version **3.3.0** (renumbered 2026-12-06: Phase 3 ships first as 3.2.0).
- **D5** `x-cf-` prefix for all extension keys; upstream `unknown-key` findings for them are allowlisted.

**Checklist:**
- [x] Spec is self-contained with zero implicit assumptions.
- [x] Contracts include validation rules and explicit error codes (§3).
- [x] Task 0 + P1–P5 are disjoint, with no concurrent file overlap (§8).
- [x] D1–D5 accepted.
- [x] Approved to launch Stage 3 (`cf-implement` / `/teamwork`) against this locked spec.

- [x] **Senior engineer approval to lock: Ralph — 2026-12-06 (locked).** D2 approval covers the pinned `@google/design.md@0.4.0` out-of-repo cache; the `setup` install itself still prompts via the `PreToolUse` HITL gate.


---

## 10. Addendum A: Workflow Integration & Cross-Course Reinforcement (approved 2026-12-06)

**Status:** Locked as an amendment (approved by Ralph 2026-12-06). **Scope:** additive only. D1–D5, the §3 contracts, the zero-dependency rule and the 20/20 skill count are unchanged. **Source:** evaluation conversation `bf042659`, items 1–6. **Ships in:** `v3.3.0`, same waves as §8.

| # | Change | Owner (joins §8 partition) | Exclusive files added | Oracle |
|---|---|---|---|---|
| A1 | **On-demand spec context:** `designmd-adapter.mjs spec [--rules]` passes through to upstream `spec --rules-only --format json` via the pinned cache (never `npx`). `cf-design-tokens/SKILL.md` tells agents to load the DESIGN.md spec on demand instead of putting it in `AGENTS.md`/rules. | P1 (subcommand + test in `designmd.test.mjs`); P3 (SKILL.md line) | — (files already owned) | `designmd.test.mjs`: `spec --rules` returns JSON with ≥ 1 rule when the cache exists; exits 2 with setup guidance when missing |
| A2 | **Specs cite design intent:** when `DESIGN.md` exists, `cf-plan` makes UI specs reference DESIGN.md sections (e.g. `DESIGN.md#Colors`, component token names) instead of raw hex values. | P3 | `skills/cf-plan/SKILL.md` (≤ 3 lines); `plans/templates/feature-spec-template.md` (§5 "Design Contract References" row) | `rg -n "DESIGN.md" skills/cf-plan/SKILL.md plans/templates/feature-spec-template.md` ≥ 2 hits |
| A3 | **Website Factory Stage 2A writes DESIGN.md first:** the creative brief becomes `DESIGN.md` (tokens + rationale, including `x-cf-backdrop` for glass), then `design-bridge.mjs` produces `design/tokens.json`, then the existing `generate-tokens.mjs` gate runs. Projects without DESIGN.md (e.g. GT-Alpaca) keep the tokens.json-only path. | P3 | `skills/cf-website-factory/SKILL.md` (Stage 2A bullet) | `rg -n "DESIGN.md" skills/cf-website-factory/SKILL.md` ≥ 1; existing `tokens.test.mjs` unchanged and passing |
| A4 | **Catch weakened tests:** add a trajectory check to `tdd-red-green-evidence.md`. Flag (`FAIL` unless an ADR or spec change justifies it) any turn that **edits existing test assertions** (`expect(`, `assert`, `toBe`, snapshot files) in the same diff as the code they cover. Wire the check into the `cf-eval` Trajectory axis rubric. | P3 | `skills/cf-eval/references/eval-rubric.md` (one row) | Rubric row present; `cf-reviewer` applies it in the Stage 4 trajectory review |
| A5 | **Rubric also used to judge dependencies:** `cf-research` applies `agent-dx-cli-scale.md` (MIT, already vendored per §3.8) when evaluating any third-party CLI/tool, next to the license/CVE checks. A score < 12/21 is recorded as a risk in `.memory/research.md`. | P3 | `skills/cf-research/SKILL.md` (≤ 3 lines) | `rg -n "agent-dx-cli-scale" skills/cf-research/SKILL.md` ≥ 1 |
| A6 | **Short lessons in other courses** (one step or prompt card each; **no new micro-labs**, since `CourseSchema.microLab` is singular, see D3): **`harness-mastery`** "Scoring CLIs for Agents" (Agent-DX rubric on `gh`, `wrangler`, one `cf-*` script); **`code-factory-sdlc`** "Catch the Gamed Test" (A4 example trajectory); **`lit-software-factory`** "Typed Contracts as Outer-Loop Boundaries" (throwing handler → Spec/Handler + Result); **`pro-setup-playbook`** "Skill Supply Chain" (`skills-lock.json`, hash pinning, and how to decide install / build / adapt / skip). Each item gets a valid `skillRef` (`cf-eval`, `cf-implement` or `cf-bootstrap`). | P4 | `academy/content/courses/{harness-mastery,code-factory-sdlc,lit-software-factory,pro-setup-playbook}/course.json` (append-only) | P5 adds assertions to `academy/tests/design-contracts.test.tsx`: each of the 4 courses contains its new item ID, `CourseSchema` parses, skill traceability stays 20/20 |

**New item IDs (A6):** `hm-step-agent-dx-cli-scoring`, `sdlc-step-catch-gamed-test`, `lsf-step-typed-contracts-boundaries`, `psp-step-skill-supply-chain`.

**Constraints:** A2–A5 add ≤ 3 lines per SKILL.md (context economics, §8.4). `rules/AGENTS.md` gets **no** new bytes from this addendum. A6 appends only: existing step IDs, order and Prompt Vault IDs don't change. `.memory/feature-map.md` changes only if new `data-testid`s appear (none expected).

**Sign-off:**
- [x] Additive amendment; §8 partitions remain disjoint (new files are assigned to exactly one owner above).
- [x] **Approved: Ralph — 2026-12-06** (Option A, "add items 1–6 as an addendum, build later in the planned order"). Execution stays gated on the `v3.2.0` merge.

---

## 11. Addendum B: UI Brief Contract, Targeted-Edit Scope & `lint-ui-brief` Oracle (approved 2026-12-07)

**Status:** Locked as an amendment (approved by Ralph 2026-12-07). **Forwarded to `v3.5.0`:** because `v3.3.0` already shipped in `895eea9` prior to this amendment, items `B1–B5` were carried forward into [`plans/frontend-craft-spec.md` §10.2](./frontend-craft-spec.md#102-addendum-b--carried-forward-ui-brief-contract-targeted-edit-scope--lint-ui-briefmjs-b1b5) to ship in `v3.5.0`. **Scope:** additive only. D1–D5, the §3 contracts, the zero-dependency rule and the 22/22 skill count are unchanged. **Source:** evaluation of `google-labs-code/stitch-skills@7a82e1b` (`plugins/stitch-utilities/skills/enhance-prompt`, Apache-2.0), items 1–5.

| # | Change | Owner (joins §8 partition) | Exclusive files added | Oracle |
|---|---|---|---|---|
| B1 | **UI Brief contract (`ui-brief.md`):** adapts the upstream gap table (platform, page type, structure, visual style, colours, components) and adds mandatory Code Factory rows: **Loading / Error / Empty states**, **WCAG 2.1 AA accessibility** (`<label>`, `:focus-visible`, contrast), **responsive viewports** (`375 / 768 / 1440 px`), and **`data-testid` selectors**. Colours must be referenced by semantic/component token name (e.g. `color.action.primary`) from `DESIGN.md` or `design/tokens.json` — never raw hex literals. | P3 | `skills/cf-website-factory/references/ui-brief.md` (with `vendored-from:` attribution header); ≤ 2 link lines in `skills/cf-website-factory/SKILL.md` | `rg -n "Loading|375|data-testid|tokens\.json" skills/cf-website-factory/references/ui-brief.md` ≥ 4 hits; `verify_skills_lock.py` green |
| B2 | **Ask before inventing (`cf-grill-me` handoff):** when a UI brief gap requires a human product decision (platform, target audience, brand mood, polarity), route to `cf-grill-me` rather than inventing requirements ("amplify the vibe" is prohibited without human sign-off). | P3 | `skills/cf-grill-me/SKILL.md` (≤ 3 lines linking `ui-brief.md` for UI gap interrogation) | `rg -n "ui-brief" skills/cf-grill-me/SKILL.md` ≥ 1 |
| B3 | **Targeted-edit scope clause:** add the explicit single-change preservation clause ("Targeted edit: apply only the specified change and preserve all unrelated layout, tokens, and behaviour") to fix/patch briefs in `cf-implement` and `cf-triage`. | P3 | `skills/cf-implement/SKILL.md` (≤ 2 lines); `skills/cf-triage/SKILL.md` (≤ 2 lines) | `rg -n "Targeted edit" skills/cf-implement/SKILL.md skills/cf-triage/SKILL.md` ≥ 2 hits |
| B4 | **Adapted UI vocabulary reference:** vendor and adapt `enhance-prompt/references/KEYWORDS.md` (component names, mood palettes, colour role terms) with the rounded-corner scale mapped to Code Factory radius tokens (`radius.none` … `radius.full`) instead of Tailwind utility classes, plus `vendored-from:` header and `skills-lock.json` entry. | P3 (file + 1 link line in `cf-design-tokens/SKILL.md`); Coordinator Synthesis (`skills-lock.json` entry) | `skills/cf-design-tokens/references/ui-vocabulary.md` | `python3 hooks/verify_skills_lock.py --json` exit 0; no raw hex or arbitrary `px` literals in `ui-vocabulary.md` |
| B5 | **Zero-dependency `lint-ui-brief.mjs` oracle + tests:** CLI (`node lint-ui-brief.mjs --file <brief.md> [--tokens <tokens.json>] [--json]`, exit `0 PASS / 1 FAIL / 2 CONFIG_ERROR`, realpath-confined to cwd, max 256 KB, Node ≥ 18 built-ins only). Fails (`1`) if: (a) any required section is missing (Platform, Page Structure, States: Loading/Error/Empty, Accessibility, Viewports 375/768/1440, `data-testid`), (b) any colour literal (`#hex` / `rgb[a]()`) appears outside the resolved palette when `--tokens` is supplied (or raw hex appears where token names are required), or (c) an edit brief omits the targeted-edit scope clause when `--mode edit` is passed. | P1 | `skills/cf-design-tokens/scripts/lint-ui-brief.mjs`; `skills/cf-design-tokens/scripts/lint-ui-brief.test.mjs` | `node --test skills/cf-design-tokens/scripts/lint-ui-brief.test.mjs` passes (valid brief → 0, missing states/a11y/viewports → 1, raw hex off-palette → 1, `--mode edit` scope clause check, path confinement → 2) |

**Constraints:** B1–B4 add ≤ 3 lines per `SKILL.md` (context economics, §8.4). `rules/AGENTS.md` gets **no** new bytes from this addendum. Both vendored/adapted references (`ui-brief.md`, `ui-vocabulary.md`) carry the §3.8 `vendored-from:` header (`google-labs-code/stitch-skills@7a82e1b`, Apache-2.0) and are pinned in `skills-lock.json`.

**Sign-off:**
- [x] Additive amendment; §8 partitions remain disjoint (B1–B4 in P3, B5 in P1, lock hash in Coordinator Synthesis).
- [x] **Approved: Ralph — 2026-12-07** ("write items 1–5 above into the open design-md-integration-spec.md"). Execution stays gated on the `v3.2.0` merge.
