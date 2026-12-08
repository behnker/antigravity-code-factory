# Creative-Director Vocabulary Reference

> **Attribution:** Original structured vocabulary guide authored for `cf-visual-assets`, grounded in photography and print craft principles highlighted in Google Cloud's *Ultimate Nano Banana prompting guide* (2026-03-05) and the [Gemini API Image Generation documentation](https://ai.google.dev/gemini-api/docs/image-generation).

Use concrete optical, lighting, and material descriptors inside `ImageBrief.creativeDirection` instead of filler buzzwords (`4k`, `8k`, `masterpiece`, `hyperrealistic`, `ultra detailed`, `trending on`), which trigger `QUALITY_TAG_ONLY`.

## 1. Lighting (`creativeDirection.lighting`)

- **Key Quality & Direction:** `diffused north-facing window key light from camera left`, `soft overhead silk-diffused studio key`, `raking late-afternoon golden-hour side light`, `crisp rim light separating subject edges from a dark backdrop`.
- **Fill & Contrast:** `gentle warm bounce fill from opposite card`, `deep controlled architectural shadows`, `even flat archival daylight illumination` (for posters, diagrams, and print flat-lays).
- **Atmosphere:** `soft overcast skylight with subtle specular wrap`, `cool cyan studio accent paired with warm tungsten practical glow`.

## 2. Camera & Format (`creativeDirection.camera`)

- **Editorial / Product:** `medium-format digital studio camera`, `large-format 4x5 view camera with tilt-shift alignment`, `35mm rangefinder camera`.
- **Illustration / Print (when non-photographic):** omit `camera` and specify medium in `intent.style` and `creativeDirection.materials` (e.g., `cotton watercolor paper`, `risograph ink on uncoated stock`).

## 3. Lens & Optical Depth (`creativeDirection.lens`)

- **Wide / Environmental:** `24mm wide-angle architectural lens at f/8 for deep front-to-back sharpness`, `35mm documentary prime at f/2.8`.
- **Natural / Tabletop:** `50mm standard prime at f/2.8 with gentle background separation`.
- **Product / Macro / Portrait:** `85mm macro prime at f/4 for crisp material grain and soft background falloff`, `105mm telephoto compression for clean studio isolation`.

## 4. Color Grade & Film Stock Feel (`creativeDirection.colorGrade`)

- **Neutral & Editorial:** `neutral natural highlights with warm travertine midtones`, `cool slate shadows with restrained warm brass accents`.
- **Film-Inspired Palettes:** `subtle Kodak Portra-inspired warm skin and pastel highlight rolloff`, `clean Fujifilm-inspired cool greens and crisp daylight whites`, `muted matte print palette with gentle shadow lift`.
- **Design-System Alignment:** Prefer setting `"styleFromTokens": true` so `style-from-tokens.mjs` injects the exact semantic hex palette and optional `component.imagery` tokens from `design/tokens.json`.

## 5. Materials & Surface Finish (`creativeDirection.materials[]`)

Specify up to 8 tactile materials so surfaces render physically rather than plastically:

- **Metals:** `brushed anodized aluminum`, `satin unlacquered brass`, `bead-blasted stainless steel`, `matte powder-coated steel`.
- **Stone & Ceramic:** `honed warm travertine`, `matte glazed stoneware`, `split-face dark slate`, `raw poured architectural concrete`.
- **Glass & Polymers:** `frosted optical glass`, `borosilicate clear laboratory glass`, `translucent ribbed polycarbonate`.
- **Textiles & Paper:** `unbleached Belgian woven linen`, `heavyweight matte cotton rag paper`, `fine-grain architectural vellum`.

## 6. Buzzword Replacement Cheat Sheet

| Avoid (`QUALITY_TAG_ONLY` / `TAG_SOUP`) | Replace With Concrete Direction |
|---|---|
| `4k, 8k, ultra detailed` | `85mm macro prime at f/4 capturing brushed aluminum grain and stone pores` |
| `hyperrealistic, photorealistic` | `medium-format studio photograph under diffused north window light` |
| `masterpiece, best quality` | `balanced three-quarter framing with deliberate negative space and calibrated shadow rolloff` |
| `cinematic, epic, dramatic` | `raking amber side light from camera right with deep slate shadow contrast` |
