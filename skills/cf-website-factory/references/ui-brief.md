<!-- vendored-from: google-labs-code/stitch-skills@7a82e1b:plugins/stitch-utilities/skills/enhance-prompt/SKILL.md | license: Apache-2.0 | adapted: 2026-12-08 -->

> **Adapted for Code Factory:** On-demand reference (not a skill; no front matter). Adapted from upstream `enhance-prompt/SKILL.md` to enforce token-only color references (`DESIGN.md` or `design/tokens.json` semantic/component names — zero raw hex literals), route missing product/taste decisions to `cf-grill-me` instead of inventing or amplifying vibes, align vocabulary with `cf-design-tokens/references/ui-vocabulary.md` and `vibe-design-and-ux-rules.md`, and satisfy `cf-design-tokens/scripts/lint-ui-brief.mjs`.

# Token-Only UI Brief Contract (`ui-brief`)

Transform rough feature or screen ideas into structured, token-backed UI briefs with zero missing states, zero unapproved invented requirements, and zero hardcoded color literals.

## 1. Gap Assessment Table (Ask Before Inventing)

Audit every screen or component brief against the table below. Whenever a product, brand mood, audience, or polarity choice is missing, route to `cf-grill-me` rather than inventing requirements or "amplifying the vibe" without human sign-off.

| Element | Check for | If missing or ambiguous... |
|---|---|---|
| **Platform** | Web / Mobile / Desktop, viewport priority | Ask via `cf-grill-me` or infer only from repo `package.json` / `next.config.*` |
| **Page Type & Opening Format** | `hero-led` (brand, storefront, portfolio) vs. `content-first` (docs, dashboard, news, tool) | Route to `cf-grill-me`; follow `vibe-design-and-ux-rules.md` R1 |
| **Visual Direction & Taste Dials** | Subject materials/audience, polarity, 3-axis dials (`Density`, `Layout Variance`, `Motion Intensity` 1–10) | Route to `cf-grill-me`; never default to beige/terracotta or dark slate + neon without justification |
| **Colours (Tokens Only)** | Semantic or component token names from `DESIGN.md` or `design/tokens.json` (e.g., `color.background`, `color.primary`, `color.action.primary`) | Look up `DESIGN.md` / `design/tokens.json`; **never** emit raw `#hex` or `rgb()` literals |
| **Page Structure** | Numbered sections, opening-screen contract, single primary CTA per section | Author structure using `ui-vocabulary.md` and variable section pacing (R2–R3) |
| **Components & Radii** | Accessible controls (segmented toggles/tabs/radios over button walls), `radius.*` tokens | Map via `cf-design-tokens/references/ui-vocabulary.md` |
| **States: Loading / Error / Empty** | Explicit loading skeleton/spinner, actionable error alert with retry, empty-state guidance | Mandatory Code Factory row: specify all three states explicitly |
| **Accessibility (WCAG 2.1 AA)** | Explicit `<label>`, `aria-invalid`/`aria-describedby`, `:focus-visible` (`focus-outline-width`), contrast `>= 4.5:1`, `touch-target-min`, `prefers-reduced-motion` | Mandatory Code Factory row: add explicit a11y contract |
| **Responsive Viewports** | Explicit behavior across **375 / 768 / 1440 px** (`100dvh`, zero horizontal overflow) | Mandatory Code Factory row: specify mobile, tablet, and desktop layout rules |
| **`data-testid` Selectors** | Stable element test IDs for routes, controls, and assertions | Mandatory Code Factory row: define selectors and sync `.memory/feature-map.md` |

## 2. Check for `DESIGN.md` and `design/tokens.json`

1. If `DESIGN.md` exists, extract semantic color roles, typography scale (`font.display`, `font.body`, `text.heading`, `text.body`, `text.sm`), and `x-cf-*` backdrop/elevation rules by token name.
2. Read `design/tokens.json` to confirm exact semantic and component keys (`color.background`, `color.surface`, `color.surface-elevated`, `color.foreground`, `color.muted-foreground`, `color.primary`, `color.primary-hover`, `color.primary-foreground`, `color.primary-text`, `color.accent`, `color.border`, `color.ring`, `color.action.primary`, `radius.*`).
3. If neither file exists yet, create `design/tokens.json` from `cf-design-tokens/resources/tokens.template.json`, replace all `cf.placeholder` tokens from Visual Direction, and compile with `generate-tokens.mjs --strict`.

## 3. UI Brief Template (`--mode create`)

Use this exact section structure when generating new screens or full-page briefs:

```markdown
[One-line description of the page purpose, opening format, and Visual Direction]

## Platform
- Target: Web, responsive across 375 / 768 / 1440 px (100dvh safe framing)
- Opening Format: [hero-led | content-first]

## Design System (from DESIGN.md / design/tokens.json)
- Polarity & Mood: [Light | Dark] — [Visual Direction summary]
- Taste Dials: Density [1-10], Layout Variance [1-10], Motion Intensity [1-10]
- Background & Surface: `color.background`, `color.surface`, `color.surface-elevated`
- Text & Ink: `color.foreground` (primary), `color.muted-foreground` (secondary)
- Interactive & Accent: `color.primary` (`color.action.primary`), `color.primary-hover`, `color.primary-foreground`, `color.border`, `color.ring`
- Typography: `font.display`, `font.body`, 3-step body scale (`text.heading`, `text.body`, `text.sm`), `tabular-nums` for metrics
- Shape & Motion: `radius.sm` (inputs), `radius.md` (containers), `radius.full` (primary controls); `140–240 ms` ease-out on `transform`/`opacity` only

## Page Structure
1. **Header:** Borderless single-line navigation; brand wordmark stronger than links; solid `color.surface-elevated` separation on scroll
2. **Opening Screen:** [Hero stage OR immediate live content/workspace per R1; single primary CTA]
3. **Core Sections:** [Variable pacing sections; zero decorative eyebrows, chips, or nested card cages]
4. **Footer:** [Schema-aligned navigation and AEO FAQ where GEO applies]

## States (Loading / Error / Empty)
- **Loading:** Pre-sized skeleton placeholders matching target layout dimensions (`CLS < 0.1`)
- **Error:** Accessible alert (`role="alert"`) using `color.destructive` with clear copy and retry action
- **Empty:** Concise guidance copy and single recovery CTA

## Accessibility (WCAG 2.1 AA)
- Labels & Forms: Explicit `<label>` per control; `aria-invalid` and `aria-describedby` for validation errors
- Focus & Targets: `:focus-visible` ring via `a11y.focus-outline-width` and `color.ring`; minimum `a11y.touch-target-min` hit areas
- Contrast & Motion: `>= 4.5:1` contrast (composite-checked if translucent); honor `prefers-reduced-motion`

## Viewports (375 / 768 / 1440)
- **375 px:** Single-column stack, zero horizontal overflow, primary controls full-width or >= `a11y.touch-target-min`
- **768 px:** Balanced two-column flow where legible, preserving `<= 65ch` reading width
- **1440 px:** Full editorial or workspace composition with sustained visual pacing below the fold

## Selectors (`data-testid`)
- `[route-root]`, `[primary-cta]`, `[loading-state]`, `[error-alert]`, `[empty-state]` (mirror in `.memory/feature-map.md`)
```

## 4. Targeted-Edit Brief Template (`--mode edit`)

When scoping a single bugfix, triage patch, or incremental UI change, include the mandatory **Targeted-Edit Scope Clause** verbatim so automated linting (`--mode edit`) and implementation agents preserve all surrounding design decisions:

```markdown
[Concise description of the single scoped UI edit]

## Platform
- Target: Web, responsive across 375 / 768 / 1440 px

## Page Structure
- Location: [Exact component/section to modify without altering surrounding layout]

## Specific Changes
- Tokens: [Reference semantic/component token names from `DESIGN.md` / `design/tokens.json` — zero raw hex]
- States: [Preserve or update Loading, Error, and Empty state behavior if touched]
- Accessibility: [Preserve WCAG 2.1 AA `<label>`, `:focus-visible`, contrast, and touch targets]
- Viewports: [Verify 375 / 768 / 1440 px layout integrity with zero horizontal overflow]
- Selectors: [Affected `data-testid` selectors mirrored in `.memory/feature-map.md`]

## Scope Clause
Targeted edit: apply only the specified change and preserve all unrelated layout, tokens, and behaviour.
```

## 5. Validate With `lint-ui-brief.mjs`

```bash
node skills/cf-design-tokens/scripts/lint-ui-brief.mjs \
  --file <brief.md> \
  --tokens design/tokens.json \
  --mode create \
  --json
```
- Pass `--mode edit` for targeted patch briefs to enforce the Targeted-Edit Scope Clause.
- Exit codes: `0` PASS, `1` FAIL (missing required section, raw hex/off-palette literal, or missing edit scope clause), `2` CONFIG_ERROR (bad flags, file > 256 KB, or path outside workspace).
