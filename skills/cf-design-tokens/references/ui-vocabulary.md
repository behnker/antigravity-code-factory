<!-- vendored-from: google-labs-code/stitch-skills@7a82e1b:plugins/stitch-utilities/skills/enhance-prompt/references/KEYWORDS.md | license: Apache-2.0 | adapted: 2026-12-08 -->

> **Adapted for Code Factory:** On-demand progressive-disclosure reference (not a skill; no front matter). Adapted from upstream `KEYWORDS.md` to align with [`vibe-design-and-ux-rules.md`](./vibe-design-and-ux-rules.md), replace Tailwind rounded-corner utilities with Code Factory `radius.*` tokens, and exclude raw color or pixel literals.

# UI/UX Vocabulary Reference

Structured UI component terminology, mood palettes, semantic color roles, and Code Factory radius token mappings for authoring UI briefs and design contracts.

## Component Keywords

### Navigation
- navigation bar, masthead, header (borderless over hero; solid separation when scrolled)
- breadcrumbs, tabs, sidebar
- mobile menu drawer, dropdown menu
- back button, close button

### Content Containers
- opening stage, hero stage (only for hero-led formats per R1)
- live content feed, workspace view, document sheet (for content-first formats per R1)
- card, editorial split, feature grid, tile (avoid nested card-in-card cages)
- modal, dialog, sheet
- accordion (including AEO FAQ accordion), collapsible section

### Forms & Selection Controls
- input field, text input (with explicit `<label>` and `aria-describedby` error binding)
- dropdown, `<select>` menu
- checkbox, radio group, segmented control, toggle switch (prefer over button walls)
- date picker, time picker
- search bar, search input
- submit button, form actions

### Calls to Action
- primary call-to-action button (at most one primary CTA per section)
- text link, icon button (minimum touch-target size via `touch-target-min`)

### Feedback & Required States
- loading skeleton, loading spinner (Loading state)
- actionable error alert with retry control (Error state)
- empty-state guidance callout (Empty state)
- toast notification, progress indicator, step indicator

### Layout
- grid layout, flexbox, asymmetric editorial split
- sidebar layout, reading column (`<= 65ch` prose width)
- full-bleed stage, contained width, max-width container
- dynamic viewport height (`100dvh` / `min-h-[100dvh]`)

## Mood & Visual Direction Palettes
Derive mood descriptors from the brief's **Visual Direction** (subject materials, environment, and audience) rather than generic category reflexes:

### Minimal / Clean
- minimal, uncluttered, architectural whitespace
- subtle surface separation, understated, focused
- distraction-free, high-legibility prose

### Editorial / Authoritative
- crisp typographic hierarchy, calm cadence, structured
- asymmetric pacing, generous margins, clean hairline dividers
- refined contrast, focused reading moments

### Playful / Expressive
- bold chromatic color-blocking, energetic, tactile
- soft rounded geometry, dynamic proportion, direct canvas interaction
- approachable, vivid, upbeat

### Technical / High-Density Workspace
- high-clarity controls, compact tabular layout (`tabular-nums`, optional `cf.dense`)
- crisp borders, muted secondary surfaces, unambiguous interactive states
- immediate tool access without a marketing hero

### Dark Polarity
- deep ink backgrounds (`dark.semantic`), elevated dark surfaces
- restrained high-contrast accents passing WCAG AA (`>= 4.5:1`)
- crisp figure-ground separation without neon glare unless brief-justified

### Tactile / Material-Driven
- subject-derived natural tones (stone, mineral, timber, textile, metal)
- matte paper surfaces, physical depth cues, warm or cool calibrated neutrals
- avoid reflex beige-and-terracotta unless justified in the Visual Direction

## Semantic Color Role Terminology
Reference colors in UI briefs exclusively by semantic or component token names from `DESIGN.md` or `design/tokens.json` (never raw color literals):

### Surfaces & Backgrounds
- `color.background` — canvas / primary page background
- `color.surface` — default card or panel surface
- `color.surface-elevated` — raised container, scrolled header, or popover surface
- `color.border` — subtle hairline dividers and control outlines

### Text & Ink
- `color.foreground` — primary body copy and headings
- `color.muted-foreground` — secondary metadata, captions, and helper copy
- `color.primary-text` / `color.accent-text` — accessible tinted text over backgrounds

### Interactive & Semantic States
- `color.primary`, `color.primary-hover`, `color.primary-foreground` — primary CTA fill and ink
- `color.accent`, `color.accent-foreground` — deliberate secondary highlight (only when brief-justified)
- `color.destructive`, `color.destructive-foreground` — destructive actions and error states
- `color.ring` — `:focus-visible` indicator ring (`a11y.focus-outline-width`)

## Shape Descriptions (Code Factory Radius Tokens)
Map corner geometry strictly to Code Factory `primitive.radius.*` tokens rather than raw CSS or Tailwind utility classes:

| Code Factory Token | Natural Language Description |
|---|---|
| `radius.none` | sharp, squared-off architectural edges |
| `radius.sm` | slightly softened corners for dense controls and inputs |
| `radius.md` | gently rounded corners for containers and interactive groups |
| `radius.lg` | generously rounded corners for featured cards and panels |
| `radius.full` | pill-shaped buttons, segmented controls, and circular indicators |
