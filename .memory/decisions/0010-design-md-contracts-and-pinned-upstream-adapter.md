# ADR-0010: DESIGN.md Design Contracts via a Pinned Upstream Adapter

**Status:** Accepted (2026-12-06, with spec lock; release `v3.3.0`)
**Date:** 2026-12-06

## Context
`google-labs-code/design.md` (Apache-2.0) defines a format for design files that both agents and humans can read, and ships `@google/design.md` (lint, diff, export, plus a programmatic `lint()` that returns the parsed model, including unknown keys and document sections). Code Factory needs (a) a place for design reasoning, (b) a design-regression gate, and (c) contrast checking for translucent surfaces. Upstream doesn't do (c): it scores alpha fills at 1.00:1 because it ignores the backdrop. The plugin must stay free of runtime dependencies.

## Decision
1. Use DESIGN.md as the human-authored design contract. Bridge it into our existing three-layer `tokens.json`, so all current checks keep running.
2. Use upstream for parsing, lint, diff and export. Don't reimplement it. Reach it through `designmd-adapter.mjs`, which imports from a **user-scoped cache outside the repo**: exact version 0.4.0, committed `package-lock.json`, `npm ci --ignore-scripts`, an integrity check, and an audit at setup. Setup is human-approved and is never run automatically by hooks.
3. Add Code Factory concepts as `x-cf-*` front-matter keys (`backdrop`, `elevation`, `semantic`, `dark`). They stay valid DESIGN.md because upstream keeps unknown keys.
4. Build blended (composite) contrast checking, prose-literal lint and the skills-lock verifier ourselves.

## Alternatives Considered
- **Reimplement the parser:** rejected. It means a YAML dependency or a fragile hand-rolled parser, and it would drift from the spec.
- **Use `npx` on every call:** rejected. It hits the network at runtime and its transitive dependency ranges aren't pinned.
- **Add as an `academy/` or plugin dependency:** rejected. It breaks the plugin's zero-dependency rule.
- **New `cf-design-md` skill:** rejected. It would break the 20/20 traceability count and add context cost; extending `cf-design-tokens` is enough.

## Consequences
- **+** Deterministic design oracles (bridge `--check`, composite contrast, diff verdict) in Stage 4.
- **+** Upstream spec churn is contained in one adapter file (the spec is alpha and pre-1.0).
- **−** Users must run a one-time approved `setup`. Without it, DESIGN.md features exit 2 with guidance; existing flows are unaffected.
- **−** Upstream 0.x breaking changes need a deliberate pin bump, with re-verified integrity, audit and golden tests.

## Addendum (2026-12-06, Stage 3 Task 0): Security Exception & Pin Facts
- **Pinned install verified:** `@google/design.md@0.4.0` integrity `sha512-7aNIv6hs…Rys9Q==` matches; 69 packages (67 MIT, 1 ISC; the package itself is Apache-2.0 via `LICENSE`, `license` field absent). Lock committed at `skills/cf-design-tokens/resources/designmd/package-lock.json`.
- **dist is fully bundled:** `dist/index.js` and `dist/linter/index.js` import only `node:` built-ins. The installed `node_modules` dependencies are never loaded at runtime; the bundled code is what runs.
- **Exception (approved by Ralph 2026-12-06):** the bundle contains `zod@3.25.76`, affected by **GHSA-mrhx-c7xc-m3w5** (High, CWE-770: memory exhaustion validating oversized constrained collections; fixed in zod `4.6.6`). No fixed 0.4.x is published (upstream `main` 0.4.1 already uses `zod ^4.6.7`).
  - **Why it's acceptable:** inputs are local, developer-authored DESIGN.md files capped at 512 KB by the adapter. They're never exposed to a network, and the impact is availability only (a local process crash).
  - **Scope:** the adapter's `setup` audit allowlists **only** this GHSA ID. Any other High/Critical advisory still blocks setup.
  - **Expiry:** re-evaluate when `@google/design.md@0.4.1+` is published, or by **2027-01-31**, whichever comes first. After that date the allowlist entry stops working and setup fails closed.
- **Upstream behavior probed:** `x-cf-*` keys are kept in `designSystem.unknownKeyValues` with no finding. The component sub-token `onSurface` is kept but triggers a non-blocking `broken-ref` warning, which the adapter allowlists for `*.onSurface` paths. `spec` supports `--rules`, `--rulesOnly` and `--format json`.
