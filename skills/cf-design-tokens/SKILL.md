---
name: cf-design-tokens
description: >-
  Token-First Design System & Vibe Design skill: manages 3-layer W3C design tokens
  (primitive, semantic, component + dark overrides), compiles tokens.json into
  Tailwind CSS v4 @theme + CSS custom properties with build-time WCAG 2.1 AA
  contrast checks (>= 4.5:1), and validates source directories against hardcoded
  colors and arbitrary spacing literals.
---

# Skill: Token-First Design Systems (`cf-design-tokens`)

Build visually distinctive, accessible, zero-"AI slop" interfaces backed by a single machine-validated `design/tokens.json` source of truth.

## References & Resources
- Vibe Design & UX Guidelines: [references/vibe-design-and-ux-rules.md](./references/vibe-design-and-ux-rules.md)
- Upstream Craft Depth Reference (on-demand; normative rules win on conflict): [references/upstream/gemini-frontend-design.md](./references/upstream/gemini-frontend-design.md)
- UI Vocabulary & Radius Token Mapping (on-demand): [references/ui-vocabulary.md](./references/ui-vocabulary.md)
- W3C 3-Layer Starter Template: [resources/tokens.template.json](./resources/tokens.template.json)

## Workflow

1. **Author `design/tokens.json` (3-Layer Hierarchy):**
   - `primitive`: Raw literal palette, spacing, typography, radii, shadows, durations.
   - `semantic`: Intent-named aliases (`background`, `foreground`, `primary`, `primary-foreground`, `muted`, `border`, `ring`, `focus-outline-width`, `touch-target-min`). Never name semantic tokens by color appearance (`blue-500`).
   - `component`: Scoped UI component tokens (`button.*`, `card.*`, `badge.*`, `glass.*`).
   - `dark.semantic`: Dark-mode semantic overrides so theme polarity flips with zero duplicated layout CSS.

2. **Compile & Enforce WCAG 2.1 AA Contrast:**
   ```bash
   node "<path-to-this-skill>/scripts/generate-tokens.mjs" \
     --config design/tokens.json \
     --out src/styles/tokens.css \
     --format tailwind-v4
   ```
   - Fails with exit `1` on cyclic `{ref}` chains, missing `{ref}` targets, unsafe CSS characters (`;`, `{`, `}`, `</style`, `javascript:`), or any paired semantic color below **4.5:1** contrast across Light & Dark modes (`foreground`, `muted-foreground`, and every `*-text` token against `background`/`surface`/`surface-elevated`/`card`, plus `*-foreground` on fill colors).

3. **Validate Source Code Against Hardcoded Literals:**
   ```bash
   node "<path-to-this-skill>/scripts/validate-tokens.mjs" --dir src/
   ```
   - Fails with exit `1` on raw CSS `#hex`/`rgb()`/`rgba()`/`hsl()` literals or arbitrary Tailwind brackets (`bg-[#...]`, `text-[13px]`, `p-[19px]`), while ignoring harmless `#anchor` hrefs, comments, and token definition files (`tokens.css`, `tokens.json`, `globals.css`).
   - Add `// @tokens-ignore-file` only to pure 3D material/scene color registries (e.g., Three.js coat hex tables).

## DESIGN.md Contract Workflow (when `DESIGN.md` exists, it is the design contract)
1. **One-time setup (human-approved, HITL-prompted):** `node "<path-to-this-skill>/scripts/designmd-adapter.mjs" setup` installs the pinned `@google/design.md@0.4.0` into an out-of-repo, integrity-checked cache (`$CF_DESIGNMD_HOME`, default `~/.cache/code-factory/designmd/0.4.0`). The zod `GHSA-mrhx-c7xc-m3w5` exception is documented until **2027-01-31** (ADR-0010). Until setup runs, every other subcommand exits `2` with `DESIGNMD_NOT_INSTALLED`, and nothing is ever fetched silently.
2. **Adapter:** `designmd-adapter.mjs model|lint --file DESIGN.md`, `diff --base <old> --head <new>` (`SHIP`/`BLOCK`), `export --file DESIGN.md --format css-tailwind|dtcg|css-vars`, `spec [--rules]`. Load the DESIGN.md format spec **on demand** with `spec --rules`. Never paste it into `AGENTS.md` or rules.
3. **Bridge → tokens:** `node "<path-to-this-skill>/scripts/design-bridge.mjs" --file DESIGN.md --out design/tokens.json [--check]` (`--check` = drift guard, writes nothing), then run step 2 above. The bridge never invents tokens from prose.
4. **`x-cf-*` front-matter keys:** `x-cf-backdrop` (`gradient|solid|sampled-image`, 1–12 opaque stops), `x-cf-elevation` (glass `blur/fill/border/shadow`), `x-cf-semantic` (alias overrides), `x-cf-dark` (`dark.semantic`). Declare `onSurface: "<component>"` to check a label against that glass component.
5. **Blended contrast:** translucent fills are composited over every sampled backdrop color, and the minimum ratio must reach 4.5:1 (3:1 for large text). Failures: `COMPOSITE_CONTRAST_FAIL`, or `MISSING_BACKDROP` (translucent fill with no `x-cf-backdrop`).
6. **Prose literals:** `validate-tokens.mjs --design-md DESIGN.md` fails with `UNTOKENIZED_PROSE_LITERAL` on any hex/`rgb[a]()` in prose that matches no token. Opt a single line out with `<!-- tokens-ignore-line -->` (there's no file-level opt-out). This can be combined with `--dir`.

## Exit Codes
- `0` — `PASS`
- `1` — `FAIL` (token/contrast/literal violation)
- `2` — `CONFIG_ERROR` (missing flags or unreadable file)
