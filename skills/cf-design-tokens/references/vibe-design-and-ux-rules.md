# Vibe Design & Token-First UX Standards

> Normative for Code Factory. `references/upstream/gemini-frontend-design.md` is pinned craft depth; where they differ, this file wins. Known deliberate deviations are listed in §5.
> **Modern Web Guidance cross-links:** Retrieve `design-token-reactivity`, `color`, and `dark-mode` via `modern-web-guidance` for modern CSS mechanisms (`oklch`, `light-dark()`, `@property`); Code Factory 3-layer `tokens.json` and composite contrast remain normative.

*Reconciled from the Code Factory Vibe Design playbook, W3C Design Token patterns (`nextlevelbuilder/ui-ux-pro-max-skill`, MIT), and pinned upstream craft guidance (`google-gemini/demolab`, Apache-2.0).*

## 1. Anti-"AI Slop" Vibe Design Principles
Generic AI sites fail because they default to predictable templates, unmotivated palettes, and decorative UI chrome. Ground every UI specification in a clear Visual Direction, format-appropriate opening screen, and token-backed surface discipline:

### Visual Direction
- **Derive aesthetic from the subject:** When the user requests a specific aesthetic, commit to it completely. When the aesthetic is open, derive palette, contrast, surface texture, and layout rhythm from the **subject's real materials, environment, and audience** rather than category defaults.
- **Justification required for model-default palettes:** Warm beige/cream paired with rust/terracotta and dark slate paired with neon purple require explicit justification in the creative brief. Starter templates ship neutral `cf.placeholder: true` tokens (`paper` / `brand` / `font.family.*`) that must be replaced with brief-derived tokens before shipping (`generate-tokens.mjs --strict`).
- **Imagery & Visual Assets:** Author and govern all AI-generated, human, and stock imagery through [`cf-visual-assets`](../../cf-visual-assets/SKILL.md) (versioned `ImageBrief` contracts, deterministic prompts, C2PA provenance, and Human-Lit sign-off).

### Opening Screen, Hero Discipline & Rhythm (R1–R4)
- **R1 — Opening-Screen Fit:** Match the opening viewport to the page's real job. **News front pages, blogs, documentation, dashboards, analytics consoles, utility tools, search/directory indexes, and minimalist CVs/resumes** open directly into live content, masthead + story grid, workspace, or typographic document sheet rather than pushing real work below a marketing banner. **Brand, product, storefront, event, portfolio, and long-form narrative pages** use a hero.
- **R2 — Non-Split Hero Composition:** On hero-led pages, reject the two-column 50/50 text-left / media-right template. Let the `<h1>` and lead visual command full width, center, or `z-index` depth. Pair the `<h1>` with **≤ 25 words** of supporting copy and **one** primary action per section (omit decorative glowing border treatments and automatic secondary ghost buttons unless two distinct user flows genuinely require them).
- **R3 — Variable Pacing & GEO Compatibility:** Reject repetitive section templates and 3–4 item KPI/metric rows at the bottom of a hero. Vary pacing deliberately across full-bleed stages, interactive tools, asymmetric editorial splits, and focused reading moments. Where GEO/AEO applies (`cf-geo-seo`), the **AEO FAQ accordion** (40–60 word answers) and **connected JSON-LD schema-aligned footer** remain required.
- **R4 — Header Separation & Glass Contrast:** Use a borderless header; on hero-led pages, let the hero surface or media bleed cleanly to `y = 0`. If the header stays fixed on scroll, give it solid surface separation once scrolled so content never collides behind nav links. Translucent glass surfaces are permitted **only** over dynamic media (3D WebGL, video, photography) and **only** with a declared `x-cf-backdrop` passing the `cf-design-tokens` composite-contrast gate (`>= 4.5:1`, or `>= 3.0:1` for large text).

## 2. Three-Layer Token Hierarchy & Typography Craft
```
primitive (raw values) ──▶ semantic (purpose/intent) ──▶ component (scoped UI)
                                  │
                                  ▼
                       dark.semantic (polarity flip)
```
- **Required Accessibility Tokens:**
  - `--focus-outline-width: 3px` (explicit `:focus-visible` ring on every interactive control)
  - `--touch-target-min: 44px` (`44px` minimum tap target for buttons, links, switches, and icon controls on touch viewports)
- **R5 — Font-Family Budget (`<= 2` families):**
  - Use at most **2 font families** (`font.display` and `font.body`, or a single versatile sans family across weights).
  - Set `font-variant-numeric: tabular-nums` on the body font for metrics, prices, counts, and timers. Reserve a 3rd monospace family strictly for code, documentation, or terminal tools (`$extensions["cf.allowMono"]: true`).
  - Select typefaces suited to the subject rather than reflexively pairing a display serif with a generic sans.
- **R6 — 3-Size Body Budget & Typographic Hierarchy:**
  - Lock **at most 3 body size steps** (`text.heading`, `text.body`, `text.sm`). Hero `<h1>` (`text.hero`) and the navbar brand wordmark are exempt; allow a 4th compact step only for explicitly requested dense dashboards or multi-column data tables (`$extensions["cf.dense"]: true`).
  - Never place text `< 13px` (`0.8125rem`) above the fold.
  - Use **sentence case** for UI labels and table headers, keep body prose `<= 65ch`, tighten display tracking to `-0.02em` to `-0.05em`, keep consecutive paragraphs and body lists at one consistent body scale, never skip heading levels (`h1` -> `h2` -> `h3`), and never use heading tags solely for visual size.

## 3. Motion, Viewport & Interactive State Discipline
- **Brisk Ease-Out Transitions:** Keep interactive transitions between **`140ms–240ms`** using smooth ease-out (`cubic-bezier(0.22, 1, 0.36, 1)`); never use `ease-in`. Animate only **`transform`**, **`opacity`**, or **`clip-path`**. Never use `transition: all` or Tailwind `transition-all`.
- **Choreograph Beats & Reduced Motion:** Structure deliberate scroll moments as *Entrance -> Hold -> Exit*. Reject idle bobbing loops and reject perpetual infinite animations unless gated behind `@media (prefers-reduced-motion: reduce)` (`motion-reduce:` / `useReducedMotion`). Disable parallax, inertia scrolling, and auto-orbiting 3D cameras under reduced motion.
- **Kinetic Headlines Legible at Rest:** Animated or kinetic hero typography must render visibly and legibly at rest (never trapped at `opacity: 0`).
- **Mobile Viewport Safety:** Use `100dvh` / `min-h-[100dvh]` instead of `100vh` / `h-screen` / `min-h-screen` so mobile Safari browser chrome does not clip opening screens.
- **No Layout Shift (CLS < 0.1):** Pre-allocate explicit `aspect-ratio` or `width`/`height` on all images, video containers, 3D stages, and dynamic cards.
- **Loading / Error / Empty States:** Every interactive form, configurator, audio player, and API call must render explicit loading feedback, actionable error alerts with retry, and empty-state guidance.

## 4. High-Impact UX & Copy Anti-Patterns to Reject
- Arbitrary Tailwind color/spacing brackets (`bg-[#1a2b3c]`, `p-[17px]`) bypassing tokens.
- Invisible focus rings (`outline-none` without `focus-visible:ring-*`) or interactive controls smaller than `44px` tap targets.
- Passive overlay divs blocking pointer/touch interaction on underlying canvases (`pointer-events: none` required on non-interactive overlays).
- **Pre-Heading Eyebrows & Decorative Chips:** `.eyebrow` / `.kicker` / `ALL CAPS` tracked-out labels perched above headings; decorative non-interactive chips, pills, or category badges of any shape (rounded or rectangular) above headings, over imagery, or inside cards (genuine semantic status cells in data tables and API references are allowed).
- **Decorative Numbering & Fake Telemetry:** Decorative `01`, `02`, `[ 01 / 04 ]`, or Roman-numeral heading prefixes when steps are not a genuine sequence; synthetic `LIVE` dots, `SCROLL` / `Scroll ↓` cues, or rotated edge text.
- **Button Walls & Nested Card Cages:** Clusters of bordered buttons for mode, filter, or size selection (use connected segmented controls, tabs, radios, switches, or `<select>`); bordered cards nested inside cards (group with whitespace, `1px` dividers, or surface tint).
- **Filler Copy & Em-Dashes:** Cut philosophical filler (*"seamless"*, *"elevate"*, *"reimagined"*, *"unleash"*, *"supercharge"*, *"next-level"*), stacked adjectives, spec-first headings instead of benefit-led headings, and `<br><em>` headline splits. Avoid em-dashes (`—`) and spaced en-dashes (` – `) in generated UI copy (user-supplied copy and content data files are preserved verbatim).
- **No Fabricated Metrics or Dummy Personas:** Use real verified data or explicit `[metric]` placeholders only. Never invent fake telemetry (`99.99% uptime`), fabricated testimonials, `Lorem ipsum`, client logos, or AI-tell dummy personas (`John Doe`, `Jane Doe`, `Acme Corp`).

## 5. Known Deliberate Deviations from Upstream
Where [`references/upstream/gemini-frontend-design.md`](./upstream/gemini-frontend-design.md) differs, this normative file wins on the following four deliberate Code Factory deviations:
1. **GEO/AEO FAQ & Schema Footer Kept (R3):** Where `cf-geo-seo` applies, pages retain the AEO FAQ accordion (40–60 word self-contained answers) and connected JSON-LD schema-aligned footer rather than omitting structured FAQ sections.
2. **Glass Over Dynamic Media Allowed With Composite Gate (R4):** Translucent glass surfaces are permitted over dynamic media **only** when backed by a declared `x-cf-backdrop` that passes the `generate-tokens.mjs` composite-contrast gate (`>= 4.5:1`, or `>= 3.0:1` for large text).
3. **Em-Dash Check Is Warning-Only:** `audit-frontend-craft.mjs` emits a non-blocking warning (`CRAFT_EM_DASH`, promoted only under `--strict`) for `—` or ` – ` in generated UI source, while skipping `.json` and `.md` content bundles so user-supplied copy stays intact.
4. **Semantic Status Cells Allowed in Data Tables:** Decorative chips/badges on headings, cards, and media are prohibited, while genuine semantic status cells inside data tables and API reference views remain permitted.
