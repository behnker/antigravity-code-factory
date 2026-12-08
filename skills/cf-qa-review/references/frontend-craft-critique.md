# Rendered Frontend Craft Critique (`browser` Subagent Rubric)

Use this rubric in Stage 4 (`cf-qa-review` and `cf-website-factory`) to evaluate actual rendered visual quality, layout ambition, and craft hygiene in a decoupled `browser` subagent pass.

## 1. Capture Protocol
1. **Run a live local server** (`next start`, `vite preview`, or `next dev`) so web fonts, CSS variables, media, and interactive components load accurately. Never audit raw `file://` HTML.
2. **Capture these exact views:**
   - **`1440×900` opening viewport** (desktop at `y = 0`, above the fold)
   - **`1440×900` scrolled `1×`, `2×`, and `3×` the viewport** (`y = 900`, `1800`, `2700` — covering mid-page progression down to the footer)
   - **`390×844` mobile opening + one scroll** (`y = 0` and `y = 844`)
3. **Screenshot storage:** Save screenshots to `proof-pack/` (for release Proof Packs) or the task artifact directory. **Never commit screenshots from `.tmp/`.**

## 2. Critique Verdict Table
Grade every criterion **`PASS`** or **`FAIL`** with **exactly one sentence of concrete visual or DOM evidence** per row:

| # | Criterion | Verdict (`PASS` / `FAIL`) | Evidence (1 sentence; quote Visual Direction for #7) |
|---|---|---|---|
| **1** | **Opening format fits page type (R1):** News, blogs, docs, dashboards, tools, directories, and CVs open directly into live content; brands, products, storefronts, events, portfolios, and long-form pages use a hero. | | |
| **2** | **Hero discipline (R2, R3):** If a hero is present, it is non-split (not a 50/50 text-left / media-right template), `<h1>` dominates, supporting copy is `<= 25` words, at most one primary CTA is shown, and no 3–4 item metric/KPI row sits at the hero bottom. | | |
| **3** | **Desktop nav & scrolled separation (R4):** Desktop nav fits on one line, wordmark/brand has stronger visual presence than nav links, hero bleeds to `y = 0` behind a borderless header, and scrolled states show clean solid separation (glass only over dynamic media with `x-cf-backdrop`). | | |
| **4** | **Ambition sustained below the fold (R3):** Scrolled sections (`1×`, `2×`, `3×`) sustain the opening screen's color conviction, typography, and custom pacing without dropping into generic three-column card rows. | | |
| **5** | **No collisions, clipping, or overflow:** Zero text/visual collisions, zero clipped display words, and zero horizontal overflow on both `1440×900` and `390×844` (including `100dvh` mobile Safari framing). | | |
| **6** | **Type hierarchy & readability (R5, R6):** Visible body typography uses `<= 3` size steps (`<= 4` only with declared `cf.dense`), zero `< 13px` (`0.8125rem`) text above the fold, `<= 2` font families (`tabular-nums` for numbers unless `cf.allowMono`), and body prose `<= 65ch`. | | |
| **7** | **Palette matches Visual Direction:** Rendered surfaces, accents, and contrast match the brief's **Visual Direction** statement (reviewer **quotes the Visual Direction statement** here). | | |
| **A2-1** | **No fabricated metrics:** Metrics, counts, and testimonials use verified data or explicit `[metric]` placeholders only (no invented `99.99% uptime`, no dummy `John Doe` / `Acme Corp` personas). | | |
| **A2-2** | **Minimum `44px` tap targets:** Interactive buttons, links, switches, and icon controls meet `>= 44px` hit areas on `390×844` mobile and exhibit clear `:focus-visible` rings. | | |
| **A2-3** | **Transition & reduced-motion hygiene:** Interactive transitions animate only `transform`, `opacity`, or `clip-path` (`140–240ms` ease-out, zero `transition: all`); perpetual infinite animations are rejected unless gated behind `prefers-reduced-motion`, and kinetic headlines render visibly at rest. | | |

## 3. Single Focused Fix Pass
- If any row receives `FAIL`, apply all fixes in **one focused pass**, re-capture the affected `1440×900` (opening + scrolled `1×`/`2×`/`3×`) and `390×844` screenshots, and update the Verdict Table in `.memory/qa-report.md` before `cf-reviewer` sign-off.
