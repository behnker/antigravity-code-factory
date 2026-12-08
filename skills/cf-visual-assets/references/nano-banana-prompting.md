# Nano Banana Prompting Engineering Reference

> **Attribution:** Original engineering summary distilled for the Antigravity Enterprise Code Factory from Google Cloud's *Ultimate Nano Banana prompting guide* (2026-03-05, [Google Cloud Blog](https://cloud.google.com/blog/products/ai-machine-learning)) and Google's [Gemini API Image Generation documentation](https://ai.google.dev/gemini-api/docs/image-generation). All guidance below is authored as original contract rules; never paste third-party marketing prose verbatim.

## 1. Core Principle: Edit, Do Not Re-Roll

Treat image generation as an iterative director's pass rather than a slot machine. When an image has the right geometry, framing, or subject placement but needs a lighting, material, or copy adjustment, switch from `generate` to an `edit` brief with an explicit `preserve[]` list instead of regenerating from scratch.

## 2. The 5-Part Narrative Formula (`intent`)

Nano Banana responds best to natural, descriptive prose structured around five clear roles rather than comma-separated keyword lists ("tag soup"):

| Field | Role | Good Example | Anti-Pattern (`lint-image-brief` code) |
|---|---|---|---|
| `verb` | Explicit directive action from `leadVerbs` | `Photograph`, `Illustrate`, `Render`, `Design`, `Edit` | `Make`, `A picture of` (`WEAK_LEAD_VERB`) |
| `subject` | Concrete primary focus and key traits | `a matte stoneware demitasse beside a brushed aluminum tamper` | `cup, tamper, coffee, studio` (`TAG_SOUP`) |
| `action` | Motion, light interaction, or state | `catching soft morning window light across brushed metal` | `without glare or clutter` (`NEGATIVE_FRAMING`) |
| `location` | Grounded setting and backdrop | `on a honed travertine counter in a sunlit studio` | `with no background distractions` (`NEGATIVE_FRAMING`) |
| `composition` | Framing, camera height, negative space | `three-quarter eye-level shot with open left margin for copy` | `8k, masterpiece, trending on` (`QUALITY_TAG_ONLY`) |
| `style` | Medium, finish, or visual genre | `clean editorial studio product photography` | `hyperrealistic, ultra detailed` (`QUALITY_TAG_ONLY`) |

## 3. Five Supported Operations (`ImageBrief.operation`)

1. **`generate`** — Fresh scene creation from `intent` + optional `creativeDirection`, `text`, and `styleFromTokens`.
2. **`reference-composite`** — Multi-image direction (up to the target model's `maxReferences` in `resources/model-capabilities.json`). Assign every reference a concise `label` and explicit `role`, then state how they interact in `relationship`.
3. **`edit`** — Surgical modification of `baseImage`. Enumerate exact mutations in `change[]` (removals like `"Remove the faint reflection"` are valid here) and lock invariant traits in `preserve[]` (`"exact geometry"`, `"camera angle"`, `"surface texture"`).
4. **`grounded`** — Factual or geographically specific imagery backed by web/reference search (`grounding.search` + `grounding.analysis`). Requires the `grounded-claim` tag for human verification.
5. **`typographic`** — Text-first layouts (posters, packaging, UI cards, diagrams). Declare every literal string inside `text[]` (`content`, `font`, `language`, optional `placement`) so `brief-to-prompt.mjs` quotes it automatically. Never embed unquoted wording like `reads HELLO` inside `intent.*` (`UNQUOTED_ONIMAGE_TEXT`).

## 4. Localization & Governance Rules

- **Localization (`localize[]`):** List target BCP-47 tags (e.g., `["es-ES", "fr-FR"]`) and include the `localized-copy` tag so a native speaker/reviewer signs off via `record-asset.mjs approve`.
- **Positive Framing:** Describe the desired empty or clean state (`"an empty sunlit cobblestone lane"`) rather than forbidden items (`"a street with no cars"`). Reserve removal language strictly for `edit.change[]`.
- **Accessibility & CLS:** Every non-decorative brief requires descriptive `usage.alt` (1–250 chars); decorative briefs must set `usage.alt` to `""`. Match `usage.renderWidth` / `renderHeight` to the model's `outputDimensions` aspect ratio (within 1%).
