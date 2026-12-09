# Browser Support Policy & Native-First Guidance

> Scaffolded non-destructively by `cf-bootstrap`. Customize this policy for your product's browser matrix.

## 1. Baseline Target
- **Default:** `Baseline Widely available` features are safe to ship without polyfills.
- **Newly available features:** Allowed only when feature-detected (`CSS.supports()`, `'popover' in HTMLElement.prototype`, etc.) with a lightweight custom fallback (`<= 20` lines, zero external polyfill dependencies) or graceful degradation.
- **Custom override:** Replace with an explicit target if needed (for example, `Baseline 2024` or `Safari 17.4+`).

## 2. Native-First Rule
- Before adding a third-party UI/DOM/date dependency, search `modern-web-guidance` for platform primitives (`<dialog closedby>`, Popover API, Anchor Positioning, `:user-invalid`, `commandfor`, View Transitions, Container Queries, `toSorted()`).

## 3. Telemetry Opt-Out
- Code Factory's `mwg-adapter.mjs` always forces `DISABLE_TELEMETRY=1`.
- For interactive `npx modern-web-guidance` calls in local shells, opt out of Clearcut telemetry via:
  ```bash
  export DISABLE_TELEMETRY=1
  ```
