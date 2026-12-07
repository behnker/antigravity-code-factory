# Framework Extraction Map (`cf-design-extract`)

Use this lookup table during **Source-Code Mode** to locate authoritative design tokens before sampling individual components. Always prefer higher-signal token/theme files over scattered inline styles.

| Stack / Signal (`package.json`) | Primary Token & Theme Files | Component & Layout Signals |
|---|---|---|
| **React / Next.js + Tailwind v4/v3** (`react`, `tailwindcss`) | `src/styles/tokens.css`, `app/globals.css` (`@theme`, `:root`, `.dark`), `tailwind.config.{js,ts}`, `design/tokens.json` | `src/components/ui/*`, `cva()` variants, `next/font/google` in `layout.tsx`, `className` spacing/radius scales |
| **Vue / Nuxt** (`vue`, `nuxt`) | `assets/css/main.css`, `nuxt.config.ts`, `vuetify.config.ts`, `uno.config.ts` | `<style scoped>` blocks, CSS vars in `App.vue`, Pinia/composable theme toggles |
| **Svelte / SvelteKit** (`svelte`, `@sveltejs/kit`) | `src/app.css`, `src/lib/styles/*`, `tailwind.config.*` | Scoped `<style>` blocks, `:global(:root)` variables, `+layout.svelte` wrappers |
| **Angular** (`@angular/core`) | `src/styles.scss`, `_theme.scss`, Angular Material `mat.define-theme` / `mat.define-palette` | Component `*.component.scss`, `:host` tokens, `angular.json` style preprocessor paths |
| **Plain CSS / SASS / Less** (no JS framework) | `:root` custom properties, `_variables.scss`, `_mixins.scss`, `@font-face` / Google Fonts `<link>` | `@media (min-width: ...)` breakpoints, base `.btn`/`.card`/`.container` selectors |

## Extraction Priority Order
1. **Formal token registries:** `design/tokens.json`, Style Dictionary configs, Tokens Studio JSON, `DESIGN.md`.
2. **Global theme stylesheets:** `@theme`, `:root` / `.dark` CSS custom properties, `tailwind.config.*`, CSS-in-JS `theme.ts`.
3. **Typography imports:** `next/font`, `@font-face`, `<link href="https://fonts.googleapis.com/...">`.
4. **Core UI primitives:** Button, Card, Navigation, Form Input (check `:focus-visible`, disabled, and error states).
5. **Deduplication & Honesty:** Consolidate near-duplicate hex colors (e.g. `#2c2c2c` vs `#333333`) with a note, and mark any missing dimension (e.g. dark mode, error palette) as `unknown`.
