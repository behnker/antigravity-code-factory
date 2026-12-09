# Feature Map (Living Runtime & Verification Contract)

> **Agent Directive:** Read this before running `cf-verify-map`, `cf-qa-review`, or debugging UI/API flows. Use the exact `data-testid` selectors, routes, and endpoints listed below. Whenever you add or modify a route, endpoint, or `data-testid` selector, update this file in the same commit.
>
> **Security Rule:** Never store plaintext passwords, API keys, or tokens in this file. Reference environment variables (e.g. `$TEST_USER_EMAIL` / `$TEST_USER_PASSWORD` from `.env.test.local`) or ephemeral seed scripts only.

## App Runtime
- **Frontend URL:** `http://localhost:3000` (Start: `pnpm run dev` or `npm run dev`)
- **Backend URL:** `N/A` (or e.g. `http://localhost:8000`, Start: `uvicorn app.main:app --reload`)
- **Health Check:** `GET /api/health` -> `200 OK`
- **Test Account Source:** Seeded via `npm run db:seed`; credentials loaded from `.env.test.local` (`$TEST_USER_EMAIL`, `$TEST_USER_PASSWORD`) — never hardcoded here.

---

## Feature Index

### 1. Home / Core Shell (`home-shell`)
- **Directory:** `src/app/`
- **Routes:** `/`
- **API Endpoints:**
  - `GET /api/health` -> `200 { status: "ok" }`
- **Key DOM Selectors:**
  - Main shell: `[data-testid="app-shell"]` (or `#main-content`)
  - Primary navigation: `[data-testid="primary-nav"]`
- **Golden Happy Path:**
  1. Navigate to `/`
  2. Assert primary navigation and main content render with zero console/page errors and zero `5xx` responses
  3. Assert zero horizontal overflow across `375px`, `768px`, and `1440px`

### 2. [Next Feature Name] (`feature-slug`)
- **Directory:** `src/features/<feature-slug>/`
- **Routes:** `/<route>`
- **API Endpoints:**
  - `GET /api/<resource>?limit=20&offset=0` -> `200 { items, total, limit, offset }`
- **Key DOM Selectors:**
  - Form / trigger: `[data-testid="<feature>-submit-btn"]`
  - Error alert: `[data-testid="<feature>-error-alert"]`
- **Golden Happy Path:**
  1. Navigate to `/<route>`
  2. Execute primary user flow using `data-testid` selectors
  3. Assert expected state transition and zero console/network errors

---

## Machine-Readable Verification Contract

> Parsed directly by `skills/cf-verify-map/scripts/run-verify-map.mjs --map .memory/feature-map.md [--all-viewports] [--a11y] [--wcag-level 2.2|2.1] [--allow-missing-axe]`. Keep the fenced block identifier exact (`json feature-map`).

```json feature-map
{
  "baseUrl": "http://localhost:3000",
  "healthCheck": "/api/health",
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
      "feature": "home-shell",
      "route": "/",
      "expectedStatus": 200,
      "waitUntil": "domcontentloaded",
      "waitForSelector": "#main-content",
      "selectors": [
        "#main-content"
      ],
      "checkOverflow": true,
      "a11y": "strict",
      "a11yModalTriggers": [],
      "timeoutMs": 15000
    },
    {
      "feature": "api-health",
      "route": "/api/health",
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

### Accessibility Target Options (`--a11y`, WCAG 2.2 AA)

- **`a11y` (`"strict" | "baseline" | "skip"`):** Optional per target; defaults to `"skip"` when `checkOverflow === false` (JSON/API routes) and `"strict"` for UI routes. `"strict"` runs `@axe-core/playwright`, ancestor-composited contrast, keyboard Tab walker (`:focus-visible`, traps, SC 2.4.11 focus-not-obscured), `a11yModalTriggers`, SC 2.5.8 `24×24` target size, labels, and document checks. `"baseline"` skips the Tab walker and `24×24` target-size sweep.
- **`a11yModalTriggers` (max 5 per target):** Clicks `triggerSelector`, asserts `modalSelector` opens and traps `Tab` focus (up to 15 steps), presses `closeKey` (default `"Escape"`), and verifies focus restores cleanly.

Example target with modal trap/restore verification (copy into `"targets"` above and replace selectors):

```json
{
  "feature": "settings-dialog",
  "route": "/settings",
  "expectedStatus": 200,
  "waitUntil": "domcontentloaded",
  "waitForSelector": "[data-testid=\"settings-panel\"]",
  "selectors": ["[data-testid=\"settings-panel\"]"],
  "checkOverflow": true,
  "a11y": "strict",
  "a11yModalTriggers": [
    {
      "triggerSelector": "[data-testid=\"open-modal-btn\"]",
      "modalSelector": "[role=\"dialog\"]",
      "closeKey": "Escape"
    }
  ],
  "timeoutMs": 15000
}
```

If `@axe-core/playwright` is missing in `cwd`, `--a11y` still executes built-in `a11y-checks.mjs` checks and returns exit `3` (`AXE_UNAVAILABLE`) unless `--allow-missing-axe` is passed; diagnose failures live per `skills/cf-qa-review/references/a11y-debugging.md`.
