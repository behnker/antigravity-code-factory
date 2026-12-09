# Feature Map — Antigravity Academy (`academy/`)

> **Agent Directive:** Read this before running `cf-verify-map`, `cf-qa-review`, or debugging Academy UI/API flows. Update this file in the same commit whenever routes, API endpoints, or key DOM selectors change.
>
> **Security Rule:** Zero plaintext secrets or tokens here. Academy v1 is stateless (`localStorage` progress) with no authentication credentials required.

## App Runtime
- **Frontend URL:** `http://localhost:3000` (Start: `cd academy && pnpm run dev`)
- **Backend URL:** Same-origin Next.js App Router API routes (`http://localhost:3000/api/*`)
- **Health Check:** `GET /api/courses?limit=1` -> `200 OK`
- **Test Account Source:** N/A (stateless public learning platform; progress stored client-side in Zod-validated `localStorage`)

---

## Feature Index

### 1. Academy Home & Hero Showcase (`academy-home`)
- **Directory:** `academy/src/app/`, `academy/src/components/AcademyShell.tsx`, `HeroShowcase.tsx`, `AntigravityArchitectureExplorer.tsx`
- **Routes:** `/`
- **Key DOM Selectors:**
  - Main container: `#main-content`
  - Hero showcase: `#hero-lab`, `#hero-heading`
- **Golden Happy Path:**
  1. Navigate to `/`
  2. Assert `#main-content`, `#hero-lab`, and `#hero-heading` render with zero console/page errors and zero `5xx` responses
  3. Assert zero horizontal overflow at `375px`, `768px`, and `1440px`

### 2. Multi-Course Curriculum Studio (`course-curriculum`)
- **Directory:** `academy/src/components/CourseCurriculumStudio.tsx`, `CourseEmblem.tsx`, `Eli5MicrolearningCard.tsx`, `VideoStage.tsx`, `InteractiveMicroLab.tsx`, `MermaidDiagram.tsx`, `ProofGalleryPanel.tsx`
- **Routes:** `/#courses`
- **API Endpoints:**
  - `GET /api/courses?limit=20&offset=0` -> `200 { items[16], total: 16, limit, offset }` (Courses `00–15`, including Course `09` `mission-control-and-ci` for `v3.2.0`, Course `10` `design-contracts` for `v3.3.0`, Course `11` `creative-direction` for `v3.4.0`, Course `12` `design-taste` for `v3.5.0`, Course `13` `accessible-by-default` for `v3.6.0`, Course `14` `native-first-web` for `v3.7.0`, and Course `15` `design-archaeology` for ADR-0015)
- **Key DOM Selectors:**
  - Courses section: `#courses`, `#courses-heading`
  - Video player stage: `[data-testid="video-stage"]`, `[data-testid="video-player"]`
  - Interactive micro-lab: `[data-testid="interactive-micro-lab"]`, `[data-testid="micro-lab-completed-badge"]`
  - Course cards: `[data-testid="course-card-<slug>"]` (e.g. `[data-testid="course-card-design-contracts"]`, `[data-testid="course-card-creative-direction"]`, `[data-testid="course-card-design-taste"]`, `[data-testid="course-card-accessible-by-default"]`, `[data-testid="course-card-native-first-web"]`, `[data-testid="course-card-design-archaeology"]`)
  - Course 14 Native Triage micro-lab (when `native-first-web` is active): `[data-testid="native-triage-lab"]`, `[data-testid="native-triage-case-<id>"]`, `[data-testid="native-triage-score"]`, `[data-testid="native-policy-target"]`, `[data-testid="native-triage-complete"]`
  - Course 13 A11y Oracle micro-lab (when `accessible-by-default` is active): `[data-testid="a11y-oracle-lab"]`, `[data-testid="a11y-lab-hiding-<id>"]`, `[data-testid="a11y-lab-contrast-<id>"]`, `[data-testid="a11y-lab-triage-<id>"]`, `[data-testid="a11y-lab-score"]`, `[data-testid="a11y-lab-complete"]`
  - Course 11 Image Brief micro-lab & before/after pairs (when `creative-direction` is active): `[data-testid="image-brief-lab"]`, `[data-testid="image-brief-lab-tab-anatomy"]`, `[data-testid="image-brief-lab-tab-rewrite"]`, `[data-testid="image-brief-lab-tab-signoff"]`, `[data-testid="image-brief-lab-fragment-<fragmentId>"]`, `[data-testid="image-brief-lab-rewrite-input"]`, `[data-testid="image-brief-lab-findings"]`, `[data-testid="image-brief-lab-signoff-<caseId>"]`, `[data-testid="image-brief-lab-score"]`, `[data-testid="course-before-after-<pairId>"]`
  - Course 10 Glass Contrast micro-lab (when `design-contracts` is active): `[data-testid="glass-lab-root"]`, `[data-testid="glass-lab-text-option-<id>"]`, `[data-testid="glass-lab-fill-option-<id>"]`, `[data-testid="glass-lab-alpha-slider"]`, `[data-testid="glass-lab-stop-<index>"]`, `[data-testid="glass-lab-min-ratio"]`, `[data-testid="glass-lab-linter-claim"]`, `[data-testid="glass-lab-complete"]`
  - Course 09 CI Budget & SARIF micro-lab (when `mission-control-and-ci` is active): `[data-testid="ci-budget-sarif-lab"]`, `[data-testid="ci-breaker-status-badge"]`, `[data-testid="ci-report-preview"]`, `[data-testid="ci-budget-sarif-verdict"]`
- **Golden Happy Path:**
  1. Scroll to `#courses`
  2. Switch between Courses `00–15` and verify Courses `00–09` and `11` render native `<video>` MP4 players (Courses `10` and `12–15` show the `coming_soon` VideoStage state) with allowlisted posters + chapter timelines, Courses `00–05` and `07–15` render `[data-testid="interactive-micro-lab"]` (Course 12 `design-taste` renders `scenario-drill` `spot-the-slop`; Course 13 renders `[data-testid="a11y-oracle-lab"]`; Course 14 `native-first-web` renders `[data-testid="native-triage-lab"]`; Course 15 `design-archaeology` renders `scenario-drill` `design-archaeology-drill`), Course `08`, Course `14`, and Course `15` render `ProofGalleryPanel`, Course `09` (`mission-control-and-ci`) renders `[data-testid="ci-budget-sarif-lab"]`, Course `11` (`creative-direction`) renders `[data-testid="image-brief-lab"]` and `[data-testid="course-before-after-edit-reroll"]`, and Mermaid SVGs render without `parsererror` or console errors
  3. Course 10 Glass Contrast lab (spec §5.3, route amended to `/#courses` because there is no `/courses/<slug>` route): click `[data-testid="course-card-design-contracts"]` → `glass-lab-min-ratio` shows `3.58` + FAIL (white text, white fill, α 0.20) → select `glass-lab-fill-option-ink`, set α 0.35 → `8.13` + PASS → `glass-lab-complete` enabled → click persists `design-contracts-glass-lab` in `completedLabIds`
  4. Course 11 Image Brief lab (spec §5.3): click `[data-testid="course-card-creative-direction"]` → poster & video render cleanly → complete Anatomy (5/5) → paste `"A busy street with no cars, 4k"` into `image-brief-lab-rewrite-input` → see `NEGATIVE_FRAMING` + `QUALITY_TAG_ONLY` in `image-brief-lab-findings` → rewrite until zero findings → complete Sign-off → lab persists in `completedLabIds` after reload

### 3. Parameterized Prompt Vault (`prompt-vault`)
- **Directory:** `academy/src/components/PromptVault.tsx`
- **Routes:** `/#prompt-vault`
- **Key DOM Selectors:**
  - Vault section: `#prompt-vault`, `#prompt-vault-heading`
  - Search input: `#prompt-vault-search`
  - Difficulty selector: `#prompt-difficulty-select`
- **Golden Happy Path:**
  1. Type a query in `#prompt-vault-search`
  2. Assert prompt cards filter deterministically (including `cf-prompt-code-intel` for `cf-code-intel`) and zero console errors occur

### 4. SDLC Loop, Comparison Lab, Repo Explorer & HITL Simulator (`academy-labs`)
- **Directory:** `academy/src/components/SdlcReferenceShowcase.tsx`, `HarnessComparisonLab.tsx`, `RepoResourceExplorer.tsx`, `HitlGateSimulator.tsx`
- **Routes:** `/#repo-hitl`
- **API Endpoints:**
  - `GET /api/resources?limit=20&offset=0` -> `200 { items, total, syncedAt }` (supports `category=rule|skill|agent|hook|sidecar|workflow|mcp-app|companion-plugin|ci-runner|memory|plan|manifest` and `q` query filtering across `v3.2.0` synced artifacts)
  - `POST /api/hitl/simulate` (Body: `{ commandLine, bypassSandbox }`) -> `200 { decision, matchedRule, reason, overwrite? }` (400 on invalid input, 415 on non-JSON)
- **Key DOM Selectors:**
  - SDLC section: `#sdlc-loop`, `#sdlc-heading`
  - Comparison lab: `#comparison-lab`, `#comparison-heading`
  - Repo & HITL wrapper: `#repo-hitl`, `#repo-explorer`, `#repo-explorer-search`
  - HITL simulator: `#hitl-simulator`, `#hitl-cmd`, `#hitl-bypass`
- **Golden Happy Path:**
  1. Fill `#hitl-cmd` with `git push origin main` and submit
  2. Assert `force_ask` decision badge renders and `POST /api/hitl/simulate` returns `200`

### 5. Four-Domain Proven Method Showcase (`four-domains`)
- **Directory:** `academy/src/components/FourDomainShowcase.tsx`, `academy/src/data/four-domain-cases.ts`
- **Routes:** `/#four-domains`
- **Key DOM Selectors:**
  - Showcase section: `#four-domains`, `#four-domains-heading`
- **Golden Happy Path:**
  1. Scroll to `#four-domains` directly below `#sdlc-loop` and above `#courses`
  2. Assert all 4 shipped/verified domain case study cards (Website, Mobile/Web 3D Game, Video Generation, App & Harness Engineering `v3.2.0`) render with ELI5/Pro copy, clicking `Open Course 08 →` selects Course `08` (`vibe-website-factory`), and clicking `Open Course 09 →` selects Course `09` (`mission-control-and-ci`) in `#courses`

---

## Machine-Readable Verification Contract

```json feature-map
{
  "baseUrl": "http://localhost:3000",
  "healthCheck": "/api/courses?limit=1",
  "viewports": [
    { "name": "mobile", "width": 375, "height": 812 },
    { "name": "tablet", "width": 768, "height": 1024 },
    { "name": "desktop", "width": 1440, "height": 900 }
  ],
  "ignoreUrls": [
    "/favicon.ico"
  ],
  "targets": [
    {
      "feature": "academy-home",
      "route": "/",
      "expectedStatus": 200,
      "waitUntil": "domcontentloaded",
      "waitForSelector": "#main-content",
      "selectors": [
        "#main-content",
        "#hero-lab",
        "#hero-heading",
        "#four-domains",
        "#four-domains-heading",
        "#courses",
        "#courses-heading",
        "[data-testid=\"video-stage\"]",
        "[data-testid=\"video-player\"]",
        "[data-testid=\"interactive-micro-lab\"]",
        "[data-testid=\"course-card-design-contracts\"]",
        "[data-testid=\"course-card-accessible-by-default\"]",
        "[data-testid=\"course-card-native-first-web\"]",
        "[data-testid=\"course-card-design-archaeology\"]",
        "#prompt-vault",
        "#prompt-vault-search",
        "#sdlc-loop",
        "#comparison-lab",
        "#repo-hitl",
        "#repo-explorer",
        "#hitl-simulator",
        "#hitl-cmd"
      ],
      "checkOverflow": true,
      "a11y": "strict",
      "timeoutMs": 15000
    },
    {
      "feature": "api-courses",
      "route": "/api/courses?limit=20&offset=0",
      "expectedStatus": 200,
      "waitUntil": "domcontentloaded",
      "selectors": [],
      "checkOverflow": false,
      "a11y": "skip",
      "timeoutMs": 10000
    },
    {
      "feature": "api-resources",
      "route": "/api/resources?limit=10&offset=0",
      "expectedStatus": 200,
      "waitUntil": "domcontentloaded",
      "selectors": [],
      "checkOverflow": false,
      "a11y": "skip",
      "timeoutMs": 10000
    },
    {
      "feature": "api-resources-phase3-mcp-app",
      "route": "/api/resources?category=mcp-app&limit=10&offset=0",
      "expectedStatus": 200,
      "waitUntil": "domcontentloaded",
      "selectors": [],
      "checkOverflow": false,
      "a11y": "skip",
      "timeoutMs": 10000
    },
    {
      "feature": "api-resources-phase3-companion-plugin",
      "route": "/api/resources?category=companion-plugin&limit=10&offset=0",
      "expectedStatus": 200,
      "waitUntil": "domcontentloaded",
      "selectors": [],
      "checkOverflow": false,
      "a11y": "skip",
      "timeoutMs": 10000
    },
    {
      "feature": "api-resources-phase3-ci-runner",
      "route": "/api/resources?category=ci-runner&limit=10&offset=0",
      "expectedStatus": 200,
      "waitUntil": "domcontentloaded",
      "selectors": [],
      "checkOverflow": false,
      "a11y": "skip",
      "timeoutMs": 10000
    }
  ]
}
```
