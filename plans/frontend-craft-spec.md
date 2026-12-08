# Feature Spec: Frontend Craft — Reconciled Design Rules, Typography Tokens, Neutral Placeholder Palette, `audit-frontend-craft` Gate & Academy Course 12 (`code-factory` v3.5.0)

**Status:** Locked — Approved for Stage 3 (2026-12-06). Sign-off: D1 (harmonized to the committed v3.2–v3.5 roadmap, `ffc3d2c`), D2–D7 and the one-line `tokens.test.mjs` change accepted. **Execution gated:** do not start until v3.3.0 (`design-md`) and v3.4.0 (`cf-visual-assets`) are merged (see §8 Task 0 preflight).
**Date:** 2026-12-06
**Research Input:** [`demolab-skill-evaluation.md`](file:///Users/ralphb/.gemini/antigravity/brain/6b34afbb-8c91-417b-b6d1-1bce6732644e/demolab-skill-evaluation.md) (Stage 1 evaluation of `google-gemini/demolab` @ `6a5e364114af46a31afd64f833a41e3d83271da6`, skill `gemini-frontend-design` v1.0.0, Apache-2.0)
**Related ADR:** [`0012-reconciled-frontend-craft-rules-and-vendored-upstream.md`](file:///Users/ralphb/Projects_Personal/Project_Antigravity/.memory/decisions/0012-reconciled-frontend-craft-rules-and-vendored-upstream.md)
**Baseline:** `code-factory` v3.4.0 (21 skills incl. `cf-visual-assets`, 12 courses `00–11`). **Hard dependencies:** v3.3.0 `design-md` (`skills-lock.json`, `hooks/verify_skills_lock.py`, `vendored-from:` header, `x-cf-backdrop` composite-contrast gate); v3.4.0 `cf-visual-assets` (imagery cross-link target).

---

## 1. Overview, Goals & Explicit Non-Goals

### 1.1 Problem Statement
1. **Our design guidance teaches template slop.** [`vibe-design-and-ux-rules.md`](file:///Users/ralphb/Projects_Personal/Project_Antigravity/skills/cf-design-tokens/references/vibe-design-and-ux-rules.md) §1–§2 prescribes a "50% Hero" on every page, a glassmorphic sticky header, a primary "glowing border-beam" CTA plus a secondary CTA, a fixed section order (Trust / Live Stats Strip → Bento / 3-Card Split), and three font families including a monospace for metrics. Google's evaluated skill names each of these as a model-default pattern that users rate lower.
2. **The starter palette is the model default.** `tokens.template.json` ships `sand` / `terracotta` / `espresso` / `pine`. That is the beige + terracotta default that upstream explicitly steers away from. Every project that starts from the template inherits it.
3. **No typography tokens.** The template has no `font` or `text` tokens, and the compiler does not map `--text-*` into Tailwind `@theme`. Font-family count and type-scale discipline can't be checked.
4. **Craft rules are prose only.** Mechanically checkable rules (`transition: all`, em-dashes in copy, eyebrow kickers, decorative `01`/`02` heading prefixes, missing reduced-motion, font-family count) have no gate.
5. **No rendered craft critique.** `cf-qa-review` checks responsiveness and accessibility at 375/768/1440. It does not check whether the design is good: opening-screen fit, ambition sustained below the fold, or collisions.

### 1.2 Goals
- **G1 Reconcile the rules:** rewrite §1–§3 of `vibe-design-and-ux-rules.md` so the Code Factory rules agree with upstream on all six conflicts (§3.1). Our file stays the normative source.
- **G2 Vendored upstream reference:** vendor `gemini-frontend-design/SKILL.md` **verbatim** (with a header) as an on-demand reference under `cf-design-tokens/references/upstream/`, pinned in `skills-lock.json`. It must never trigger as a standalone skill.
- **G3 Typography tokens:** add `font.display` / `font.body` and a `text.hero` + 3-step body scale to the template. The compiler maps `--text-*` into `@theme inline`.
- **G4 Neutral placeholder palette:** replace the starter palette with a cool neutral `ink` / `paper` ramp plus a `brand` accent. Brief-owned primitives are marked `$extensions["cf.placeholder"]: true`.
- **G5 Compiler craft checks:** add warnings to `generate-tokens.mjs` for unresolved placeholders, more than 2 font families, more than 3 body text steps, and text steps under 13 px. `--strict` turns warnings into failures.
- **G6 `audit-frontend-craft.mjs`:** a zero-dependency static source gate, wired into `cf-website-factory` Stage 4 and `cf-qa-review`.
- **G7 Brief & pipeline:** replace the "50% Hero Stage Contract" with an **Opening-Screen Contract** and a **Visual Direction** statement in the brief template and in `cf-website-factory` Stages 1–2.
- **G8 Rendered critique rubric:** a `frontend-craft-critique.md` reference for the `browser` subagent (desktop 1440×900 opening + scrolled sections, mobile 390×844).
- **G9 Academy Course 12 `design-taste`:** 7 steps, 5 prompts, using the existing `scenario-drill` micro-lab kind (no schema change).

### 1.3 Explicit Non-Goals
- **No restyling of the Academy app or of shipped sites** (GT-Alpaca, herd_and_co). The Academy's glassmorphic system (ADR-0002) stays. This spec changes plugin guidance and gates for future work only. Existing sites can opt in by running the new checks.
- No new top-level skill. Everything extends `cf-design-tokens`, `cf-website-factory` and `cf-qa-review`. Skill count stays at **21**.
- No change to `cf-verify-map` viewports (375/768/1440 stay as they are). The 390×844 view is used by the rendered critique only.
- No new npm or PyPI dependencies, in the plugin root or in `academy/`.
- No imagery rules beyond a cross-link. Image generation, briefs and provenance belong to `cf-visual-assets` (v3.4.0).
- No edits to the vendored upstream file. Disagreements are resolved in our own rules file (§3.1, §3.2).
- No automated A/B preference evaluation pipeline. One manual blind comparison is a Stage 4 oracle (S12), not shipped tooling.

### 1.4 Success Criteria (Machine Oracles)
| # | Oracle | Pass condition |
|---|---|---|
| S1 | `node --test skills/cf-design-tokens/scripts/*.test.mjs` | All pass, including new `craft.test.mjs` and the updated template test |
| S2 | `node generate-tokens.mjs --config resources/tokens.template.json --out /tmp/t.css` | exit `0`; stderr lists `PLACEHOLDER_TOKEN` warnings for every `cf.placeholder` primitive; CSS contains `--font-display`, `--font-body`, `--text-hero`, `--text-heading`, `--text-body`, `--text-sm` in both `:root` and `@theme inline` |
| S3 | Same command with `--strict` | exit `1` with `PLACEHOLDER_TOKENS_UNRESOLVED` |
| S4 | Fixture `fixtures/craft/three-fonts.tokens.json` with `--strict` | exit `1`, `TYPO_FONT_FAMILY_LIMIT`; adding root `$extensions["cf.allowMono"]: true` → exit `0` |
| S5 | Fixture `fixtures/craft/five-steps.tokens.json` with `--strict` | exit `1`, `TYPO_BODY_SCALE_LIMIT` (hero exempt); `cf.dense: true` allows 4 steps, never 5 |
| S6 | `node audit-frontend-craft.mjs --dir fixtures/craft/slop-site --json` | exit `1`; findings contain exactly the IDs listed in `fixtures/craft/slop-site.expected.json` (§3.5) |
| S7 | `node audit-frontend-craft.mjs --dir fixtures/craft/clean-site --strict` | exit `0`, zero findings |
| S8 | `python3 hooks/verify_skills_lock.py --json` | exit `0`; lock contains the vendored upstream entry with sha256 `ddb259be8994bd83beaac0c70eaa0d199175c4b54e4200bed5b82c0ec1614e23` for the body below the header (§3.2) |
| S9 | `rg -n -i "50% hero\|border-beam\|stats strip\|JetBrains Mono" skills/` | Zero matches outside `references/upstream/` |
| S10 | `cd academy && pnpm run sync:resources && bash ../skills/cf-next-verify/scripts/verify-stack.sh . --coverage` | Green; skill traceability shows 21/21 |
| S11 | `cd academy && pnpm run verify:map` | 13/13 courses at 375/768/1440; Course 12 renders `[data-testid="interactive-micro-lab"]` |
| S12 | Blind A/B (manual, Stage 4): 4 briefs × {v3.4.0 rules, v3.5.0 rules}, same model, judged by `cf-eval` in a clean context | v3.5.0 preferred in ≥ 3/4 briefs. The result is recorded in `.memory/qa-report.md` and is used as Course 12's evidence |
| S13 | `wc -c rules/AGENTS.md` and `python3 scripts/check_docs_sync.py --changed` | ≤ 10,240 B; `OK` |

---

## 2. System Architecture

### 2.1 Component Diagram
```mermaid
flowchart LR
  BR["vibe-brief-template.md (Opening-Screen Contract + Visual Direction)"] --> TJ["design/tokens.json (from template v2)"]
  TJ --> GT["generate-tokens.mjs (+ placeholder and typography checks)"]
  GT --> CSS["src/styles/tokens.css (@theme: --font-*, --text-*)"]
  RULES["vibe-design-and-ux-rules.md (reconciled, normative)"] -.-> AG["Agent build (Stage 3)"]
  UP["references/upstream/gemini-frontend-design.md (verbatim, pinned)"] -.-> AG
  AG --> SRC["src/**"]
  SRC --> AFC["audit-frontend-craft.mjs"]
  SRC --> VT["validate-tokens.mjs (unchanged)"]
  AFC --> QA["cf-qa-review / cf-website-factory Stage 4"]
  CRIT["frontend-craft-critique.md"] -.-> BRW["browser subagent (1440x900 + 390x844)"]
  BRW --> QA
  LOCK["skills-lock.json (v3.3.0)"] --> VSL["verify_skills_lock.py"]
  UP --> VSL
```

### 2.2 Sequence: Brief → Ship
```mermaid
sequenceDiagram
  participant H as Human
  participant A as Agent
  participant GT as generate-tokens
  participant AFC as audit-frontend-craft
  participant B as browser critique
  H->>A: Brief (subject, audience, page type)
  A->>A: Visual Direction (1 sentence) + Opening-Screen Contract
  A->>GT: tokens.json with placeholders replaced (--strict)
  GT-->>A: exit 0 (WCAG + typography + no placeholders)
  A->>A: Build sections
  A->>AFC: --dir src --strict (greenfield)
  AFC-->>A: exit 0 or findings
  A->>B: 1440x900 opening + scrolled, 390x844
  B-->>A: rubric verdict + one focused fix pass
  A->>H: cf-reviewer SHIP/BLOCK
```

---

## 3. Contracts & Validation Schemas
All scripts are Node ≥ 20 ESM with no dependencies. They follow the house conventions already used by `validate-tokens.mjs`: exit `0` PASS, `1` FAIL, `2` CONFIG_ERROR; a realpath check that `--dir` / `--config` resolve inside `process.cwd()`; `isDirectExecution` via `fs.realpathSync`; and an optional `--json` output.

### 3.1 Reconciled Rules — `skills/cf-design-tokens/references/vibe-design-and-ux-rules.md`
Rewrite §1 "Anti-AI-Slop" and the Typography Craft part of §2, and extend §3 Motion. §2 token hierarchy, the a11y tokens and §4 anti-patterns stay; §4 gains items. Required resolutions:

| # | Old rule (remove) | New rule (normative) |
|---|---|---|
| R1 | "50% Hero Rule" on every page | **Opening-Screen Fit:** news, blogs, docs, dashboards, tools, directories and CVs open directly into content. Brand, product, storefront, event, portfolio and long-form pages use a hero. |
| R2 | Display H1 + 1–2 sentences + glowing primary CTA **+ secondary CTA** | Non-split hero (no 50/50 text-left / media-right template). `h1` commands full width, centre or depth. ≤ 25 words of supporting copy. **One** primary action per section. |
| R3 | Section rhythm: Hero → Trust / Live Stats Strip → Bento / 3-Card → … | **No fixed rhythm.** No 3–4 item KPI/stat strip. Vary pacing (full-bleed stage, tool, asymmetric editorial split, reading moment). The AEO FAQ (from `cf-geo-seo`) and the schema-aligned footer stay required where GEO applies. |
| R4 | Sticky **glassmorphic** header | Borderless header; the hero bleeds to `y = 0`; solid surface separation once scrolled. Glass is allowed only over dynamic media, and only with a declared `x-cf-backdrop` that passes the v3.3.0 composite-contrast gate. |
| R5 | Display + body + **JetBrains Mono for metrics** | **≤ 2 families**; `font-variant-numeric: tabular-nums` for numbers. Mono only for code, docs or terminal tools (`cf.allowMono`). Typeface chosen to fit the subject; no reflex display-serif + generic-sans pairing. |
| R6 | (none) | **3-size body budget** (`text.heading` / `text.body` / `text.sm`). Hero `h1` and the brand wordmark are exempt. 4 steps only for requested dense dashboards (`cf.dense`). No text under 13 px above the fold. Sentence-case labels. Body ≤ 65ch. Display tracking −0.02em to −0.05em. |

New §1 subsection **Visual Direction:** derive palette, contrast and rhythm from the subject's real materials, environment and audience. Beige/cream + rust/terracotta and dark slate + neon purple need explicit justification in the brief.

§3 Motion additions: transitions 140–240 ms with ease-out (`cubic-bezier(0.22, 1, 0.36, 1)`), never `ease-in`; animate only `transform` / `opacity` / `clip-path`; never `transition: all`; no idle bobbing loops; kinetic headlines must be legible at rest (never stuck at `opacity: 0`).

§4 additions: eyebrow/kicker labels above headings; decorative non-interactive chips or badges of any shape (semantic status cells in data tables are allowed); decorative `01`/`02` or Roman-numeral heading prefixes; fake "LIVE" dots or "SCROLL" cues; button walls (use segmented controls, tabs or radios for choices); cards nested in cards; filler copy ("seamless", "elevate", "reimagined"); em-dashes in generated copy (user-supplied copy is preserved verbatim).

Imagery: one line linking to `cf-visual-assets` (v3.4.0). No duplicated image rules.

**Precedence note (top of file, ≤ 300 B):** "Normative for Code Factory. `references/upstream/gemini-frontend-design.md` is pinned craft depth; where they differ, this file wins. Known deliberate deviations are listed in §5." §5 lists: R3 (GEO FAQ kept), R4 (glass allowed over media with composite contrast), the em-dash rule being a warning only, and status chips allowed in data tables.

### 3.2 Vendored Upstream Reference
- **Path:** `skills/cf-design-tokens/references/upstream/gemini-frontend-design.md`
- **Header (exactly 2 lines, then a blank line, then the verbatim body):**
  ```
  <!-- vendored-from: google-gemini/demolab@6a5e364114af46a31afd64f833a41e3d83271da6:skills/gemini-frontend-design/SKILL.md | license: Apache-2.0 | adapted: none (verbatim) -->
  <!-- Code Factory: on-demand reference only. Normative rules live in ../vibe-design-and-ux-rules.md (wins on conflict). -->
  ```
- **Body:** byte-identical to upstream, including its YAML front matter. The front matter stays inside a reference file and is never loaded as a skill: it is not at `skills/*/SKILL.md`, so it can't trigger. Body sha256 = `ddb259be8994bd83beaac0c70eaa0d199175c4b54e4200bed5b82c0ec1614e23`.
- **License:** add `skills/cf-design-tokens/references/upstream/LICENSE-demolab` (Apache-2.0 text, sha256 `c95bae1d…efe2c`) and a NOTICE line in `README.md` → Attributions.
- **Lock entry** in `skills-lock.json` (format per `design-md-integration-spec.md` §3.7, shipped in v3.3.0): `{ "target": "<path>", "source": "google-gemini/demolab", "commit": "6a5e364…", "upstreamPath": "skills/gemini-frontend-design/SKILL.md", "license": "Apache-2.0", "sha256": "<hash of whole target file as written>" }`. The upstream-body hash is recorded as `upstreamSha256` if the v3.3.0 lock schema allows extra keys. Otherwise it is recorded only in this spec and the ADR.
- `cf-design-tokens/SKILL.md` gains **one** reference link line. Always-on context grows by 0 bytes.

### 3.3 `tokens.template.json` v2
Semantic **key names stay the same** (`background`, `surface`, `surface-elevated`, `foreground`, `muted-foreground`, `primary`, `primary-hover`, `primary-foreground`, `primary-text`, `accent`, `accent-foreground`, `accent-text`, `destructive`, `destructive-foreground`, `border`, `ring`), so consumer CSS keeps working. Primitives change:

| Primitive | Values | `cf.placeholder` |
|---|---|---|
| `color.paper.{50,100,200}` | `#F4F6F8`, `#E8ECF0`, `#CDD4DC` | **true** (background tint comes from the brief) |
| `color.ink.{600,700,800,900,950}` | `#4A5361`, `#3A424E`, `#262C35`, `#14181E`, `#0A0D11` | false |
| `color.brand.{300,600,700,800}` | `#9DB4FF`, `#2B4FD8`, `#2140B0`, `#1A3390` | **true** (accent comes from the brief) |
| `color.white`, `color.crimson.600` | `#FFFFFF`, `#B91C1C` | false |
| `font.family.display`, `font.family.body` | `"system-ui, sans-serif"` (both) | **true** |
| `text.size.{hero,heading,body,sm}` | `clamp(3.5rem, 7.5vw, 8rem)`, `1.75rem`, `1.0625rem`, `0.875rem` | false |
| spacing / radius / duration / a11y | unchanged, except `duration.normal` `240ms` → `200ms` (inside the 140–240 ms band) | false |

Semantic additions: `font.display` → `{primitive.font.family.display}`, `font.body` → `{primitive.font.family.body}`, `text.{hero,heading,body,sm}` → the primitive sizes, plus `$type` (`fontFamily`, `dimension`). `accent*` references `brand.*` by default, with `$description`: "Set a distinct accent only if the brief justifies a second deliberate color."

Light mapping: background `paper.50`; surface `white`; surface-elevated `paper.100`; foreground `ink.900`; muted `ink.700`; primary `brand.600`; primary-hover `brand.700`; primary-text `brand.700`; border `paper.200`. Dark mapping: background `ink.950`; surface `ink.900`; surface-elevated `ink.800`; foreground `paper.50`; muted `paper.200`; primary `brand.600`; primary-text `brand.300`; border `ink.700`.

**Pre-computed contrast (all ≥ 4.5):** light: fg/bg 16.44, muted/bg 9.37, muted/elevated 8.55, primary-fg/primary 6.54, primary-text/bg 7.99, primary-text/elevated 7.29, destructive 6.47. Dark: fg/bg 17.97, muted/bg 13.02, muted/elevated 9.40, primary-text/bg 9.65, primary-text/elevated 6.96.

Placeholder marker (W3C `$extensions`, already skipped by `flattenLayer` because the key starts with `$`):
```json
"paper": { "$extensions": { "cf.placeholder": true, "cf.placeholderHint": "Tint from the subject's materials (Visual Direction)." }, "50": { "$value": "#F4F6F8", "$type": "color" } }
```
The marker may sit on a group (it applies to all descendant leaves) or on a leaf. Root-level `$extensions` may contain `cf.allowMono: boolean` and `cf.dense: boolean`.

### 3.4 `generate-tokens.mjs` Extensions (backward compatible)
- **Tailwind mapping:** also emit `@theme inline` entries for semantic `--text-*` keys (`--text-heading: var(--text-heading);`). Existing `--font-*` mapping is unchanged. CSS for token files without `text` keys is byte-identical to v3.4.0 output.
- **New export** `checkCraft(tokens, flattened) → { warnings: Warning[] }`, where `Warning = { id: string, path: string, message: string }`:
  | ID | Rule |
  |---|---|
  | `PLACEHOLDER_TOKEN` | One warning per leaf under a `cf.placeholder: true` node in `primitive` |
  | `TYPO_FONT_FAMILY_LIMIT` | More than 2 semantic `--font-*` keys (3 allowed with `cf.allowMono`) |
  | `TYPO_BODY_SCALE_LIMIT` | More than 3 semantic `--text-*` keys, excluding `--text-hero` and `--text-wordmark` (4 with `cf.dense`) |
  | `TYPO_SMALL_STEP` | Any `--text-*` resolving to a plain `rem`/`px` value < 0.8125rem / 13px. `clamp()`/`calc()` are skipped |
- **CLI:** new flag `--strict`. Warnings print to stderr as `WARN [ID] path: message`. Without `--strict` → exit `0`. With `--strict` → exit `1`, and the first line is `FAIL PLACEHOLDER_TOKENS_UNRESOLVED (n)` when placeholders exist, otherwise `FAIL CRAFT_WARNINGS (n)`. `compileTokens()` return value gains `warnings` (additive).
- Contrast failures stay hard errors, as today.

### 3.5 `skills/cf-design-tokens/scripts/audit-frontend-craft.mjs`
```
node audit-frontend-craft.mjs --dir <src> [--strict] [--json] [--allow-mono] [--ext tsx,jsx,html,css,mdx,astro,svelte,vue]
```
- **Scan:** files under `--dir` matching `--ext` (default as shown). Skips `node_modules`, `.next`, `dist`, `build`, `out`, `coverage`, `.git`, and files > 1 MB. Comments are stripped before matching (`//…`, `/*…*/`, `<!--…-->`). `// @craft-ignore-file` in the first 5 lines skips a file; `// @craft-ignore-next-line` skips one line.
- **Rules:**
  | ID | Severity | Detection |
  |---|---|---|
  | `CRAFT_TRANSITION_ALL` | error | `transition:\s*all\b` in CSS/inline style, or class token `transition-all` |
  | `CRAFT_REDUCED_MOTION_MISSING` | error | Scan set contains `@keyframes`, `animation-timeline`, or an `animate-[` / `animation:` declaration, and no file contains `prefers-reduced-motion` or `useReducedMotion` / `motion-reduce:` / `motion-safe:` |
  | `CRAFT_FONT_FAMILY_LIMIT` | warning | Distinct families across `next/font/google` / `next/font/local` imports, `@font-face { font-family }` and `fonts.googleapis.com … family=` > 2 (3 with `--allow-mono`) |
  | `CRAFT_EYEBROW` | warning | Class token matching `/^(eyebrow\|kicker\|overline)/`, or a single `className` containing both `uppercase` and `tracking-(wide\|wider\|widest\|\[0\.[1-9])` |
  | `CRAFT_DECORATIVE_NUMBERING` | warning | Same-line `<h[1-3][^>]*>\s*(0\d\b\|\[\s*0\d\|[IVXL]+\.\s)` |
  | `CRAFT_FILLER_COPY` | warning | Same-line heading text (`<h1-3>…</h`) containing `\b(seamless(ly)?\|elevate[sd]?\|reimagine[sd]?\|unleash\|supercharge[sd]?\|next-level)\b` (case-insensitive) |
  | `CRAFT_EM_DASH` | warning | `—` or ` – ` inside JSX text or string literals in `tsx/jsx/html/mdx/astro/svelte/vue` (not CSS). Content data files (`*.json`, `*.md`) are never scanned, so user-supplied copy is preserved |
  | `CRAFT_FAKE_TELEMETRY` | warning | JSX text exactly `LIVE`, `SCROLL`, or `Scroll ↓` (trimmed, case-sensitive) |
- **Output:** text lines `file:line [ID] (severity) message`. `--json` → `{ status: "PASS"|"FAIL", errors: n, warnings: n, findings: [{file, line, id, severity, excerpt}] }`, with `excerpt` ≤ 120 chars and secrets never echoed (the excerpt is the matched token only).
- **Exit:** `1` if any error, or if any warning with `--strict`; `2` on bad flags or a path escaping cwd; otherwise `0`.
- **Fixtures:** `scripts/fixtures/craft/slop-site/` (one file per rule, with intentional violations) plus `slop-site.expected.json` (`[{file, line, id}]`, the exact set); `scripts/fixtures/craft/clean-site/` (same features done right, including `prefers-reduced-motion`, 2 fonts and `tabular-nums`). Both are marked `@tokens-ignore-file` where they contain hex values for `validate-tokens`.

### 3.6 Brief Template & Pipeline Text
- `cf-website-factory/references/vibe-brief-template.md`:
  - **Visual Direction (new, required):** `<One sentence naming the subject's materials, environment and audience → palette and contrast intent. If beige/terracotta or slate/neon: justify.>`
  - **Palette Polarity:** examples become placeholders (`<derived from Visual Direction>`). No sand/terracotta example text.
  - **Typography:** `<Display or single family> + <Body>` (≤ 2; mono only for code/docs tools).
  - Replace **50% Hero Stage Contract** with **Opening-Screen Contract:** format `hero-led | content-first`; if hero-led: spatial direction (pick from or adapt the upstream §2 directions, never by business type alone), `h1`, ≤ 25-word support, one primary action, lead visual (3D asset + static fallback, image brief ref, or interactive stage), motion beats.
  - Proof Pack: add `03b-below-fold-1440px.png`. Existing filenames are unchanged.
- `cf-website-factory/SKILL.md`: Stage 1 replaces "50% Hero anchor" with "Visual Direction + Opening-Screen Contract". Stage 2 adds "replace every `cf.placeholder` token; compile with `--strict`". Stage 4 gate list adds `audit-frontend-craft.mjs --dir src/ --strict` (greenfield) and the browser critique per §3.7.
- `cf-qa-review/SKILL.md`: one gate line (`audit-frontend-craft.mjs --dir <src>`; warnings listed in `qa-report.md` with a disposition) and one link to the critique rubric.
- `academy/content/courses/vibe-website-factory/course.json` line ~103: "50% Hero anchor" → "Visual Direction + Opening-Screen Contract". One `keyTakeaways` line links to Course 12. No other edits.

### 3.7 Rendered Critique Rubric — `skills/cf-qa-review/references/frontend-craft-critique.md`
A checklist for the `browser` subagent. It captures **1440×900 opening**, **1440×900 after scrolling 1×, 2× and 3× the viewport**, and **390×844 opening + one scroll**, from a local server (so fonts load). The verdict is a table of PASS / FAIL with one sentence of evidence per row:
1. Opening format fits page type (R1).
2. Hero, if present: non-split, `h1` dominant, ≤ 25 words, one CTA, no bottom stat strip.
3. Desktop nav on one line; wordmark stronger than links; clean separation when scrolled.
4. Ambition sustained below the fold (no drop into generic 3-card rows).
5. No text/visual collisions, clipped display words or horizontal overflow (desktop + mobile).
6. Visible body type hierarchy uses ≤ 3 sizes; nothing under 13 px above the fold.
7. Palette matches the Visual Direction statement (reviewer quotes it).
Fixes are applied in **one** focused pass, then re-captured. Screenshots go to `proof-pack/` or the artifact dir, never committed from `.tmp/`.

---

## 4. Database & State Changes
None. No server state, no DB, no Academy runtime state changes. New files are static plugin assets and test fixtures. `skills-lock.json` gains one entry (two if `LICENSE-demolab` is locked separately).

---

## 5. UI/UX & Accessibility — Academy Course 12 `design-taste`

### 5.1 Course Bundle `academy/content/courses/design-taste/course.json`
Same `CourseSchema` as Courses 00–11 (ELI5 + Pro steps, Prompt Vault, chapters). Seven steps:
1. Why every AI site looks the same: model-default aesthetics.
2. Opening-screen fit: hero-led vs. content-first.
3. Visual Direction: from subject materials to tokens (template v2 placeholders, `--strict`).
4. Type discipline: 2 families, 3 body sizes, `tabular-nums`.
5. Copy and motion hygiene: benefit-led headings, filler, em-dashes, 140–240 ms ease-out.
6. Taste as a gate: deterministic (`audit-frontend-craft`) vs. judgment (browser critique).
7. Evaluating third-party skills: vendor claims, conflicts with house rules, pinning, blind A/B (cross-links Course 10 `design-contracts` step 7 for lock mechanics).

Five Prompt Vault cards: `cf-prompt-visual-direction`, `cf-prompt-opening-screen-contract`, `cf-prompt-craft-audit`, `cf-prompt-rendered-critique`, `cf-prompt-skill-conflict-review`. Each has `skillRef` `cf-design-tokens`, `cf-website-factory` or `cf-qa-review`.

Media: no new MP4 in this spec. `VideoStage` shows its existing no-video state if the course has no `video` (check during Task 0; if `video` is required by the schema, reuse the Course 08 explainer with a chapter subset and record that as a deviation).

### 5.2 Micro-Lab (existing `scenario-drill` kind, no schema change)
`id: "spot-the-slop"`, 6 scenarios (schema max), each with 3–4 options and ELI5 + Pro feedback:
1. News front page brief → correct: open into masthead + story grid.
2. Hero with left H1 + paragraph + 2 buttons + 4-stat strip → correct: identify the split, second CTA and stat strip.
3. Artisan bakery, open aesthetic → correct: direction from materials (not beige/terracotta by reflex).
4. Pricing page using JetBrains Mono for numbers → correct: `tabular-nums` on the body font.
5. "01 / Seamlessly elevate your workflow" heading → correct: drop the numbering, lead with the benefit.
6. `transition-all` on cards plus an idle bobbing loop → correct: explicit properties, 140–240 ms, honor reduced motion.

### 5.3 States, a11y & Selectors
- Static JSON is Zod-validated at `sync:resources`; an invalid lab fails the build. There is no runtime fetch, so there is no loading state. A missing `microLab` → the existing "lab unavailable" empty state.
- Existing `InteractiveMicroLab` keyboard / focus-visible / `aria-live` behavior is reused unchanged.
- `data-testid` contract: reuse `interactive-micro-lab` and `micro-lab-completed-badge`. No new selectors. `.memory/feature-map.md` §2 updates the counts (`items[13]`, Courses `00–12`) and Golden Path step 2 adds "Course 12 renders `[data-testid="interactive-micro-lab"]`".

---

## 6. Security, Scalability & Testing Checklist
- **Secrets:** none introduced. Audit excerpts echo only the matched token.
- **Input boundaries:** all CLIs validate flags, refuse paths outside cwd (realpath), cap file size (1 MB) and file count (10,000; above that → exit 2 `SCAN_LIMIT`), and treat `__proto__` / `constructor` keys in token JSON as errors (existing guard).
- **ReDoS:** every regex is linear (no nested quantifiers). Tests include a 1 MB single-line file that must finish in < 2 s.
- **Supply chain:** vendored file pinned by sha256 in `skills-lock.json`; Apache-2.0 LICENSE + NOTICE; zero new packages.
- **Tests (`scripts/craft.test.mjs`, `node:test`):**
  - Template v2 compiles; contrast results match §3.3 (±0.01); `--text-*` appear in `@theme`; warnings list equals the placeholder leaves.
  - `--strict` exit codes (S3–S5) via real subprocesses (pattern from v3.0.1 symlink tests).
  - Back-compat: a v3.4.0-style token file without `text`/`font`/`$extensions` → byte-identical CSS and zero warnings.
  - `checkCraft` edge cases: placeholder on group vs. leaf; `cf.allowMono` / `cf.dense`; `clamp()` skipped by `TYPO_SMALL_STEP`; empty layers.
  - Audit: slop-site exact match with `expected.json`; clean-site zero findings; ignore-file and ignore-next-line; comment stripping (an em-dash inside a comment is not reported); `.json`/`.md` not scanned; path escape → 2; unknown flag → 2; 1 MB timing.
- **Updated existing test:** `tokens.test.mjs` line 22 assertion `--color-primary: #0F5E57` → `#2B4FD8`. This is the only edit to that file. Note: the v3.3.0 `design-md` spec's S11 "byte-identical template output" guard is intentionally superseded here; regenerate its golden in Task 0.
- **Academy:** `academy/tests/design-taste.test.tsx` checks that the course parses, the lab has 6 scenarios with exactly one correct option each, that every scenario's correct option is reachable by keyboard, and that the completion badge persists across a remount (existing `completedLabIds`).

---

## 7. Selective Autonomy & Verification Oracles
| Task | Class | Reason | Oracle |
|---|---|---|---|
| Reconciled rules text (§3.1) | **Human-Lit** | Core design contract for every future site | Human review of diff + S9 |
| Vendoring + lock entry + LICENSE (§3.2) | **Human-Lit** | Supply-chain policy | S8 + human review of lock diff |
| Template v2 palette and typography (§3.3) | Lights-Out | Machine-checked contrast | S1, S2 |
| Compiler craft checks (§3.4) | Lights-Out | Deterministic | S1, S3–S5 |
| `audit-frontend-craft.mjs` + fixtures (§3.5) | Lights-Out | Exact-match fixture oracle | S6, S7 |
| Brief / SKILL text (§3.6), critique rubric (§3.7) | Lights-Out (docs) | Text with grep oracle | S9, S13 |
| Course 12 JSON + test | Lights-Out | Zod + Vitest + verify:map | S10, S11 |
| Blind A/B (S12) | **Human-Lit** | Taste verdict; generator must not grade itself | `cf-eval` in a clean context + human read of results |

Merge requires S1–S11 and S13 green, `cf-reviewer` **SHIP**, and S12 recorded. If S12 fails (fewer than 3/4), the result goes to the human: either ship with the evidence noted or revise §3.1.

---

## 8. Atomic Task Breakdown (Task 0 + Non-Overlapping Partitions, ≤ 4 Concurrent Workers)

### Execution Order
1. **Task 0** (Coordinator, sequential, Human-Lit): **preflight** (STOP if any fails: `plugin.json` version is `3.4.0`; `skills-lock.json`, `hooks/verify_skills_lock.py` and `skills/cf-visual-assets/SKILL.md` exist; `python3 hooks/verify_skills_lock.py --json` exits 0; working tree clean; no other agent session is mid-build); branch `feat/v3.5.0-frontend-craft` from `main`; confirm the v3.3.0 lock schema; vendor the upstream file + LICENSE; write fixtures `fixtures/craft/**` and `slop-site.expected.json` (the shared contract); regenerate the v3.3.0 template golden after P1 lands (placeholder noted).
2. **Parallel Wave:** P1 ∥ P2 ∥ P3 ∥ P4.
3. **Coordinator Synthesis:** `skills-lock.json`, versions, docs-sync, `sync:resources`.
4. **Verification Wave:** P5 (`cf-tester`) → Stage 4 (`cf-reviewer` + `browser` + S12 `cf-eval`).

### File Ownership Matrix
| Phase / Worker | Exclusive files (create/edit) | Forbidden |
|---|---|---|
| **Task 0 — Coordinator** | `.memory/decisions/0012-*.md`; `skills/cf-design-tokens/references/upstream/{gemini-frontend-design.md,LICENSE-demolab}`; `skills/cf-design-tokens/scripts/fixtures/craft/**` | All scripts, SKILL files, academy |
| **P1 — `cf-backend` (Token Toolchain)** | `skills/cf-design-tokens/scripts/{generate-tokens.mjs,craft.test.mjs}`; `skills/cf-design-tokens/resources/tokens.template.json`; `skills/cf-design-tokens/scripts/tokens.test.mjs` (line 22 only) | `audit-frontend-craft.mjs`, references, other skills, academy |
| **P2 — `cf-backend` (Craft Audit)** | `skills/cf-design-tokens/scripts/{audit-frontend-craft.mjs,audit-frontend-craft.test.mjs}` | `generate-tokens.mjs`, fixtures (read-only; defects go back to the Coordinator), academy |
| **P3 — Docs & Rules (`cf-architect`)** | `skills/cf-design-tokens/references/vibe-design-and-ux-rules.md`; `skills/cf-design-tokens/SKILL.md`; `skills/cf-website-factory/{SKILL.md,references/vibe-brief-template.md}`; `skills/cf-qa-review/{SKILL.md,references/frontend-craft-critique.md}` | Scripts, upstream file, academy, `rules/**` |
| **P4 — `cf-frontend` (Academy)** | `academy/content/courses/design-taste/course.json`; `academy/content/courses/vibe-website-factory/course.json` (two lines, §3.6) | `academy/src/**`, `academy/tests/**`, generated manifests, plugin files |
| **Coordinator Synthesis** | `skills-lock.json`; `plugin.json` (3.5.0, description); `README.md` (incl. Attributions/NOTICE); `rules/AGENTS.md` (≤ 160 B under §5: "Web UI: follow `cf-design-tokens` reconciled craft rules; run `audit-frontend-craft` before PR."); `.memory/{architecture,feature-map,tasks}.md`; run `check_docs_sync.py --write`, `sync:resources` | — |
| **P5 — `cf-tester`** | `academy/tests/design-taste.test.tsx` | All source (reports defects, doesn't fix silently) |
| **Stage 4 — `cf-reviewer` + `browser` + `cf-eval`** | `.memory/qa-report.md` | Everything else |

### Rollback
- Pre-merge: `cf-rewind --dry-run`, then restore. Post-merge: `git revert <sha>` back to the v3.4.0 merge commit.
- Kill switches: every new check is a **warning** unless `--strict` is passed. Projects that do not run `audit-frontend-craft` are unaffected. Existing `tokens.json` files without `text`/`font`/`$extensions` compile byte-identically.

---

## 9. Stage 2 Senior Engineer Sign-Off
**Decisions locked by this spec (change any before approving):**
- **D1** Version **v3.5.0**, after `cf-visual-assets` (v3.4.0) and `design-md` (v3.3.0). *Sign-off note:* the user chose "after visual assets". The committed roadmap (`ffc3d2c`) had already pulled Phase 3 (`code-factory-lsp`, Mission Control, CI runner) forward to **v3.2.0** (locked, in progress), so this spec is v3.5.0 rather than v3.4.0, and Phase 3 is not deferred again.
- **D2** Our reconciled rules file is normative. The upstream file is vendored **verbatim** as an on-demand reference and wins nowhere. No fork of the upstream prose.
- **D3** Adopt all six upstream resolutions (R1–R6), with the four deliberate deviations listed in §3.1 (GEO FAQ, glass over media with composite contrast, em-dash as a warning, status chips in data tables).
- **D4** New checks are warnings by default; `--strict` promotes them. `cf-website-factory` greenfield builds run `--strict`; brownfield and `cf-qa-review` runs report warnings with a disposition.
- **D5** Semantic token names stay the same; only primitives change. Placeholders use W3C `$extensions["cf.placeholder"]`.
- **D6** Academy delivery is a standalone **Course 12 `design-taste`**, using the existing `scenario-drill` lab kind (no schema change, no new MP4).
- **D7** No retrofitting of the Academy, GT-Alpaca or herd_and_co in this spec. Opt-in audits of those sites are follow-up tasks.

**Checklist:**
- [x] Spec is self-contained with zero implicit assumptions.
- [x] Contracts include validation rules and explicit error/warning IDs (§3).
- [x] Task 0 + P1–P5 are disjoint, with no concurrent file overlap (§8).
- [x] D1–D7 accepted (2026-12-06).
- [x] Approved to launch Stage 3 (`cf-implement` / `/teamwork`) against this locked spec.

---

## 10. Locked Addenda (`fe6b496d` Evaluation — Approved 2026-12-08)

**Status:** Locked as an additive amendment (approved by Ralph 2026-12-08). **Constraints:** zero new skills (root skill count stays `22/22`), zero new npm/PyPI dependencies, `0` extra bytes in `rules/AGENTS.md` (existing §8 `<= 160 B` line stays within `<= 10,240 B`), and existing §8 partition boundaries remain strictly disjoint.

### 10.1 Addendum A — Selective `taste-design` Adaptations (`google-labs-code/stitch-skills@7a82e1b`, Apache-2.0)
| # | Change | Owner (joins §8 partition) | Exclusive Files / Scope | Oracle |
|---|---|---|---|---|
| **A1** | **2 Additional Anti-Slop Rules in `audit-frontend-craft.mjs`:** add `CRAFT_VH_SCREEN` (`warning`: flags `h-screen` / `min-h-screen` / `100vh` where `min-h-[100dvh]` / `100dvh` prevents mobile Safari clip) and `CRAFT_PLACEHOLDER_PERSONA` (`warning`: flags AI-tell dummy names/stats in TSX/HTML copy such as `John Doe`, `Jane Doe`, `Acme Corp`, `Nexus`, `LABEL // 202\d`, and invented `99.9[89]% uptime`). | Task 0 (`slop-site` + `slop-site.expected.json`) + **P2** (`audit-frontend-craft.mjs` + tests) | `skills/cf-design-tokens/scripts/{audit-frontend-craft.mjs,audit-frontend-craft.test.mjs}` + Task 0 fixtures | Exact match against `slop-site.expected.json`; `clean-site` has 0 findings; ReDoS 1 MB `< 2 s` |
| **A2** | **No Fabricated Metrics, 44px Tap Targets & Reduced-Motion Hygiene:** codify *No Fabricated Metrics* (real data or explicit `[metric]` placeholders only), `44px` minimum tap targets, `transform`/`opacity`-only transitions, and explicit rejection of perpetual infinite animations without `prefers-reduced-motion` inside `vibe-design-and-ux-rules.md` and `frontend-craft-critique.md`. | **P3** | `skills/cf-design-tokens/references/vibe-design-and-ux-rules.md`, `skills/cf-qa-review/references/frontend-craft-critique.md` | Grep verification + `cf-reviewer` diff check |
| **A3** | **3-Axis Taste Calibration Dials:** add human-chosen **Density (1–10)**, **Layout Variance (1–10)**, and **Motion Intensity (1–10)** fields to `vibe-brief-template.md` and note them in `cf-grill-me` Stage 2A interrogation. | **P3** | `skills/cf-website-factory/references/vibe-brief-template.md`, `skills/cf-grill-me/SKILL.md` (`<= 3` lines combined with B2) | `rg -n "Density|Layout Variance|Motion Intensity" skills/cf-website-factory/references/vibe-brief-template.md` |
| **A4** | **Academy Exercises (No Schema Change):** weave *Spot the AI Slop & Fabricated Metrics* + *3-Axis Taste Calibration* into Course 12 `design-taste` Steps 3/5/6 and `spot-the-slop` (keeping `6` scenarios max), and append one concise **Dark Loop vs. Lit Factory** callout (`stitch-loop` vs. `cf-loop-engineer` + `cf-verify-map` + `cf-eval`) into Course 04 `academy/content/courses/lit-software-factory/course.json` (additive takeaway/note only; preserve existing step/prompt IDs). | **P4** | `academy/content/courses/design-taste/course.json`, `academy/content/courses/lit-software-factory/course.json` (additive note only) | Zod `CourseSchema` valid; `22/22` skill traceability green |

### 10.2 Addendum B — Carried-Forward UI Brief Contract, Targeted-Edit Scope & `lint-ui-brief.mjs` (`B1–B5`)
Carried forward from `plans/design-md-integration-spec.md` §11 (`v3.3.0` shipped in `895eea9` before Addendum B was appended). Source: `google-labs-code/stitch-skills@7a82e1b` (`enhance-prompt`, Apache-2.0).
| # | Change | Owner (joins §8 partition) | Exclusive Files / Scope | Oracle |
|---|---|---|---|---|
| **B1** | **UI Brief Contract (`ui-brief.md`):** adapts upstream gap table with mandatory Code Factory rows (**Loading/Error/Empty states**, **WCAG 2.1 AA**, **375/768/1440 viewports**, **`data-testid` selectors**, semantic token names from `DESIGN.md`/`design/tokens.json` — never raw hex) + `vendored-from:` header. | **P3** | `skills/cf-website-factory/references/ui-brief.md`; `<= 2` link lines in `skills/cf-website-factory/SKILL.md` | `rg -n "Loading|375|data-testid|tokens\.json" skills/cf-website-factory/references/ui-brief.md` ≥ 4 hits; `verify_skills_lock.py` exit `0` |
| **B2** | **Ask Before Inventing (`cf-grill-me` handoff):** route missing product/mood/polarity decisions to `cf-grill-me` rather than inventing requirements. | **P3** | `skills/cf-grill-me/SKILL.md` (`<= 3` lines linking `ui-brief.md` + A3 taste dials) | `rg -n "ui-brief" skills/cf-grill-me/SKILL.md` ≥ 1 |
| **B3** | **Targeted-Edit Scope Clause:** add explicit single-change preservation clause ("Targeted edit: apply only the specified change and preserve all unrelated layout, tokens, and behaviour") to fix/patch briefs. | **P3** | `skills/cf-implement/SKILL.md` (`<= 2` lines); `skills/cf-triage/SKILL.md` (`<= 2` lines) | `rg -n "Targeted edit" skills/cf-implement/SKILL.md skills/cf-triage/SKILL.md` ≥ 2 hits |
| **B4** | **Adapted UI Vocabulary (`ui-vocabulary.md`):** vendor/adapt `enhance-prompt/references/KEYWORDS.md` mapping rounded-corner scale to Code Factory radius tokens (`radius.none` … `radius.full`) with `vendored-from:` header + `skills-lock.json` entry. | **P3** (+ Coordinator Synthesis lock entry) | `skills/cf-design-tokens/references/ui-vocabulary.md`; `<= 1` link line in `skills/cf-design-tokens/SKILL.md` | `python3 hooks/verify_skills_lock.py --json` exit `0`; zero raw `#hex` or arbitrary `px` literals |
| **B5** | **Zero-Dep `lint-ui-brief.mjs` Oracle + Tests:** Node `>= 18` built-ins only (`node lint-ui-brief.mjs --file <brief.md> [--tokens <tokens.json>] [--mode create|edit] [--json]`, exit `0/1/2`, realpath-confined to cwd, max `256 KB`). Fails (`1`) on missing required sections (Platform, Page Structure, States: Loading/Error/Empty, Accessibility, Viewports 375/768/1440, `data-testid`), raw hex/off-palette color literals, or missing targeted-edit scope clause when `--mode edit`. | **P1** | `skills/cf-design-tokens/scripts/lint-ui-brief.mjs`, `skills/cf-design-tokens/scripts/lint-ui-brief.test.mjs` | `node --test skills/cf-design-tokens/scripts/lint-ui-brief.test.mjs` passes (valid `0`, missing sections `1`, raw hex `1`, `--mode edit` clause `1`, path escape `2`) |

### 10.3 Baseline Test Alignment Note (Post-`v3.4.0` — P5 `cf-tester`)
Because `v3.3.0` and `v3.4.0` landed exact `12`-course assertions across `academy/tests/{api-routes,schemas-and-prompts,micro-lab-and-media}.test.*`, **P5 (`cf-tester`)** is explicitly authorized to update those existing course-count expectations from `12 → 13` (Courses `[0..12]`, treating Course 12 `design-taste` `coming_soon` video state cleanly like Course 10 `design-contracts`) alongside creating `academy/tests/design-taste.test.tsx`. `academy/src/**` remains strictly untouched per D7.
