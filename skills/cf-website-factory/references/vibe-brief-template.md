# Vibe-Design Creative Brief & Proof Pack Template

## 1. Creative Brief
- **Project / Brand Name:** `<Brand & Product>`
- **Primary Audiences:**
  1. `<Audience 1 & primary CTA>`
  2. `<Audience 2 & primary CTA>`
  3. `<Audience 3 & primary CTA>`
- **Visual Direction (required):** `<One sentence naming the subject's materials, environment, and audience -> palette and contrast intent. If beige/terracotta or slate/neon: justify explicitly.>`
- **Visual Anchor References:** `<Attach real renders / screenshots / brand photography>`
- **Palette Polarity:**
  - Default Mode: `<derived from Visual Direction; replace cf.placeholder tokens in design/tokens.json>`
  - Dark Mode Override: `<derived from Visual Direction; maintain >= 4.5:1 WCAG contrast>`
- **Typography:** `<Display or single family> + <Body>` (`<= 2` families; `tabular-nums` for numbers; mono only for code/docs/terminal tools with `cf.allowMono`)
- **3-Axis Taste Calibration Dials (human-chosen):**
  - **Density (1–10):** `<1–10; 1 = gallery-spacious breathing room, 10 = compact workspace (set cf.dense only when >= 7)>`
  - **Layout Variance (1–10):** `<1–10; 1 = calm uniform grid, 10 = asymmetric editorial pacing & layered depth>`
  - **Motion Intensity (1–10):** `<1–10; 1 = instant crisp state transitions, 10 = choreographed scroll stages (140–240 ms ease-out, prefers-reduced-motion honored)>`
- **Opening-Screen Contract:**
  - Format: `hero-led | content-first` (news, blogs, docs, dashboards, tools, directories, CVs open into content; brand, product, storefront, event, portfolio, long-form use a hero)
  - Spatial Direction *(if `hero-led`)*: `<Pick from or adapt cf-design-tokens/references/upstream/gemini-frontend-design.md §2; never choose by business type alone>`
  - H1 Headline & Value Prop (SSR HTML): `<Dominant H1 + <= 25 words supporting copy>`
  - Primary Action (one per section): `<Single primary CTA label & target>`
  - Lead Visual *(or Opening Workspace if `content-first`)*: `<3D asset + static fallback, ImageBrief ref, interactive stage, or live content/tool surface>`
  - Motion Beats *(Entrance -> Hold -> Exit)*: `<140–240 ms ease-out; kinetic headline legible at rest>`
  - Optional Audio Atmosphere: `<track.mp3, off by default, accessible toggle>`
- **GEO Hub-and-Spoke Routes:** `/`, `/<spoke-1>`, `/<spoke-2>`, `/<spoke-3>`, `/faq`

## 2. Proof Pack Capture Checklist (For Engineering Case Studies)
Save clean, credential-free artifacts under `proof-pack/`:
- `01-bootstrap.txt` — `cf-bootstrap` output & initial `.memory/` + `plans/` tree
- `02-tokens-and-glb.json` — WCAG contrast pass log + before/after GLB byte reduction
- `03-hero-1440px.png` & `03-hero-375px.png` — Above-the-fold opening screen (desktop + mobile)
- `03b-below-fold-1440px.png` — Scrolled below-the-fold desktop sections at `1440px` viewport height
- `04-theme-polarity-dark.png` — Live dark-mode token polarity switch
- `05-key-spokes.png` — Secondary routes & interactive configurators
- `06-gates-summary.txt` — `verify-stack`, `validate-tokens`, `audit-frontend-craft`, `audit-threejs`, `audit-geo-seo`, `cf-verify-map` outputs
- `07-walkthrough.webm` / `.mp4` — End-to-end interactive walkthrough recording
