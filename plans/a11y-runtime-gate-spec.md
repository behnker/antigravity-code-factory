# Feature Spec: WCAG 2.2 AA Runtime Accessibility Gate, Chrome DevTools Diagnostic Integration & Academy Course 13 (`code-factory` v3.6.0)

**Status:** Locked (Approved 2026-12-07 by Ralph). **Execution gated:** implementation starts after `v3.3.0`, `v3.4.0`, and `v3.5.0` merge.  
**Date:** 2026-12-07  
**Research Input:** [`a11y-debugging-evaluation.md`](file:///Users/ralphb/.gemini/antigravity/brain/9204a4b0-4161-4836-9381-7137357e6ca7/a11y-debugging-evaluation.md) (evaluation of `ChromeDevTools/chrome-devtools-mcp` @ `dff6128`, v1.15.0, Apache-2.0)  
**Related ADR:** [`0014-wcag-2-2-a11y-runtime-gate-and-academy-course.md`](file:///Users/ralphb/Projects_Personal/Project_Antigravity/.memory/decisions/0014-wcag-2-2-a11y-runtime-gate-and-academy-course.md)  
**Baseline:** `code-factory` `v3.5.0` (13 courses `00–12`, ADRs `0002–0013`, 22 skills incl. `cf-design-extract` + `cf-visual-assets`). **Execution gated:** Task 0 rebases onto the `v3.5.0` merge commit after `v3.3.0`, `v3.4.0`, and `v3.5.0` land.  
**Pre-Approved Decisions (2026-12-06 / 2026-12-07):**
- `chrome-devtools-plugin` (`antigravity-plugins-official/plugin/chrome-devtools-plugin`) installed.
- `@axe-core/playwright` (`axe-core`, MPL-2.0) approved as an unmodified, pinned `devDependency` in target apps (not in plugin root).
- Normative baseline upgraded from **WCAG 2.1 AA** to **WCAG 2.2 AA**.
- `cf-grill-me` defaults confirmed (`proceed`): `v3.6.0`/ADR-0014/Course 13, hybrid `AXE_UNAVAILABLE` exit `3` + `--allow-missing-axe`, 2.2 AA target-size/focus-not-obscured rules & exemptions, `a11y` + `a11yModalTriggers` feature-map contract, dedicated `a11y-oracle-lab`, and `rules/AGENTS.md` §5.2 bump within `<= 10,240 B`.

---

## 1. Overview, Goals & Explicit Non-Goals

### 1.1 Problem Statement
1. **No deterministic rendered-DOM accessibility gate:** `cf-design-tokens` checks build-time tokens, and `cf-qa-review` relies on visual `browser` inspection. Nothing deterministically verifies live ARIA trees, ancestor-composited contrast, keyboard Tab order, `:focus-visible` rings, modal focus traps, WCAG 2.2 target sizes, or obscured focus across `375px`, `768px`, and `1440px`.
2. **Upstream `a11y-debugging` snippets have oracle defects (D1–D7):**
   - **D1:** `rgba(0, 0, 0, 0)` (`transparent`) is parsed as opaque black `[0, 0, 0]`, producing both false FAILs and false PASSes.
   - **D2:** Alpha, gradients, and background images are ignored.
   - **D3:** Orphaned-input check fails to skip `type="hidden"` and doesn't verify `aria-labelledby` target IDs exist.
   - **D4:** Viewport check echoes `meta` text without detecting `user-scalable=no` or `maximum-scale < 2`.
   - **D5:** `reducedMotion` reads the browser setting rather than whether page CSS/JS handles `prefers-reduced-motion`.
   - **D6:** `48×48` tap target heuristic does not match WCAG 2.2 SC 2.5.8 (`24×24`).
   - **D7:** Prose-only output cannot drive a deterministic `SHIP`/`BLOCK` gate.
3. **Visual-only contrast passes invite oracle gaming:** Upstream's troubleshooting note encourages judging contrast visually from screenshots; `cf-eval` needs an explicit trajectory guard against marking contrast PASS from screenshots alone.
4. **Human judgment gap:** Automated tools detect ~45–55% of WCAG issues. Engineers still must inspect alt-text quality, meaningful reading order, screen-reader announcements, and false/incomplete findings.

### 1.2 Goals
- **G1 `cf-verify-map --a11y` runtime gate:** Extend `run-verify-map.mjs` with `--a11y`, `--wcag-level 2.2|2.1`, and `--allow-missing-axe` backed by a new zero-dependency module `skills/cf-verify-map/scripts/a11y-checks.mjs`.
- **G2 Pinned project-local `axe-core` integration:** Resolve `@axe-core/playwright` from `cwd` (`createRequire`) alongside Playwright; fail on `critical`/`serious` violations and record `moderate`/`minor`/`incomplete` as warnings.
- **G3 Custom deterministic runtime checks (fixing D1–D7):**
  - Ancestor-walking composite contrast reusing `parseColor`, `compositeOver`, and `relativeLuminance` from `skills/cf-design-tokens/scripts/generate-tokens.mjs` (zero duplicated color math).
  - Keyboard Tab walker (order, visible `:focus-visible` indicator delta, trap detection, SC 2.4.11 `focus-not-obscured` via `elementFromPoint`, and deterministic `a11yModalTriggers` entry/trap/Escape-restore verification).
  - WCAG 2.2 SC 2.5.8 target-size check (`>= 24×24` CSS px, exempting inline prose links and `24px` spacing clearance).
  - Label & `aria-labelledby` ID-ref resolution (excluding hidden inputs).
  - Document-level checks (`lang`, `title`, zoom-blocking viewport parser, `prefers-reduced-motion` support detection).
- **G4 Feature-map contract extension:** Add optional `a11y` (`"strict" | "baseline" | "skip"`) and `a11yModalTriggers` fields to `json feature-map` targets and `feature-map-template.md`.
- **G5 Diagnostic playbook & trajectory rubric:** Add `skills/cf-qa-review/references/a11y-debugging.md` (routing live diagnosis through installed `chrome-devtools-plugin` + corrected snippets, pinned in `skills-lock.json`), wire `run_a11y_gate` into `workflows/cf-qa-gate/`, and add the visual-contrast oracle-gaming trigger to `skills/cf-eval/references/eval-rubric.md`.
- **G6 Normative WCAG 2.2 AA upgrade:** Update `rules/AGENTS.md` §5.2 (`<= 10,240 B` cap preserved), `cf-plan`, `cf-qa-review`, `cf-frontend`, and `cf-verify-map`. Adds **0** new skills (skill count stays unchanged).
- **G7 Academy Course 13 `accessible-by-default` + dogfooding:** Install pinned `@axe-core/playwright` in `academy/`, run `cf-verify-map --a11y` against `academy/` to catch and fix real defects, capture real `BLOCK → fix → SHIP` Proof artifacts, and ship Course 13 with a new `a11y-oracle-lab` micro-lab.

### 1.3 Explicit Non-Goals
- No runtime dependencies added to the `code-factory` plugin root (`axe-core` lives strictly in consumer target apps).
- No duplicate copy of `chrome-devtools-plugin`'s `a11y-debugging/SKILL.md` in `skills/`.
- No new top-level `cf-*` skill (adds 0 new skills; baseline traceability count remains unchanged).
- No automated screen-reader audio synthesis or heuristic NLP grading of `alt`-text meaning (explicitly taught as human judgment in Course 13).
- No database, auth, or server state in `academy/`.
- No unpinned `^`/`*` version range for `@axe-core/playwright` in `academy/package.json`.

### 1.4 Success Criteria (Machine Oracles)
| # | Oracle | Pass condition |
|---|---|---|
| S1 | `node --test skills/cf-verify-map/scripts/*.test.mjs` | All existing + new `a11y-checks.test.mjs` unit & fixture tests pass (including D1 transparent-bg, glass backdrop, focus trap, obscured focus, 24×24 target exemptions, broken `aria-labelledby`, zoom-blocking viewport, missing-axe exit `3`, and `--allow-missing-axe` exit `0`/`1`) |
| S2 | `node skills/cf-verify-map/scripts/run-verify-map.mjs --map <fixture> --a11y` on planted-defect HTML fixtures | Exit `1` with exact deterministic defect codes (`A11Y_AXE_VIOLATION`, `A11Y_CONTRAST_FAIL`, `A11Y_FOCUS_NOT_VISIBLE`, `A11Y_FOCUS_TRAP`, `A11Y_FOCUS_OBSCURED`, `A11Y_MODAL_TRAP_FAIL`, `A11Y_TARGET_SIZE_FAIL`, `A11Y_ORPHANED_CONTROL`, `A11Y_VIEWPORT_ZOOM_BLOCKED`, `A11Y_DOC_LANG_MISSING`) |
| S3 | `node skills/cf-verify-map/scripts/run-verify-map.mjs --map <fixture> --a11y` on clean HTML fixture | Exit `0`, zero blocking findings |
| S4 | `python3 -m unittest discover -s hooks -p "test_*.py"` | All pass, including `workflows/cf-qa-gate` `run_a11y_gate` validation & propagation tests + `test_docs_sync.py` |
| S5 | `python3 workflows/validate_workflows.py --json` | `2/2` valid, including `run_a11y_gate` arg |
| S6 | `python3 hooks/verify_skills_lock.py --json` | Exit `0` with `a11y-debugging-ref` locked (Apache-2.0) |
| S7 | `python3 scripts/check_docs_sync.py --changed` | Exit `0` |
| S8 | `wc -c rules/AGENTS.md` | `<= 10,240 B` |
| S9 | `cd academy && pnpm run sync:resources && bash ../skills/cf-next-verify/scripts/verify-stack.sh . --coverage && pnpm audit --audit-level=high` | 0 CVEs (High/Critical), `micro-lab-engine.ts` >= 95%, 100% skill traceability (unchanged baseline count), `0` `depcruise` violations |
| S10 | `cd academy && pnpm run verify:map -- --a11y` | Exit `0` across `375px`, `768px`, `1440px` across all 14 courses (`00–13`), including Course 13 `[data-testid="a11y-oracle-lab"]` |

---

## 2. System Architecture

### 2.1 Component Diagram
```mermaid
flowchart LR
  FM[".memory/feature-map.md (a11y + a11yModalTriggers)"] --> RVM["run-verify-map.mjs --a11y"]
  RVM -->|"createRequire(cwd)"| AXE["@axe-core/playwright (target app devDep)"]
  RVM --> AC["a11y-checks.mjs (zero-dep runtime checks)"]
  AC -->|"import parseColor, compositeOver, relativeLuminance"| GT["cf-design-tokens/scripts/generate-tokens.mjs"]
  RVM -->|"exit 1 / 3 + JSON report"| QG["workflows/cf-qa-gate/workflow.py"]
  RVM -.->|"exit 3 AXE_UNAVAILABLE or diagnostic fail"| CDP["chrome-devtools-plugin / browser subagent + a11y-debugging.md"]
  SL["skills-lock.json"] -->|"sha256-tree-v1"| REF["cf-qa-review/references/a11y-debugging.md"]
```

### 2.2 Sequence: Stage 4 Runtime Gate & Diagnosis
```mermaid
sequenceDiagram
  participant QA as Stage 4 (cf-qa-review / cf-qa-gate)
  participant RVM as run-verify-map.mjs --a11y
  participant AXE as @axe-core/playwright
  participant AC as a11y-checks.mjs
  participant CDP as chrome-devtools-plugin / browser
  QA->>RVM: --map .memory/feature-map.md --all-viewports --a11y
  RVM->>RVM: Run route, selector, console, network, overflow checks
  RVM->>AC: Run ancestor contrast, Tab walker, modal checks, 24x24 targets, refs, doc
  alt @axe-core/playwright installed in cwd
    RVM->>AXE: AxeBuilder(page).withTags(wcag22aa).analyze()
    AXE-->>RVM: violations + incomplete
  else missing and !allowMissingAxe
    RVM-->>QA: exit 3 (AXE_UNAVAILABLE) + built-in results
  end
  alt FAIL (exit 1) or AXE_UNAVAILABLE (exit 3)
    QA->>CDP: Diagnose failing selector via take_snapshot + a11y-debugging.md
    CDP-->>QA: Root cause + human-judgment notes -> .memory/qa-report.md
  else PASS (exit 0)
    RVM-->>QA: PASS JSON -> .memory/qa-report.md
  end
```

---

## 3. Contracts & Validation Schemas

### 3.1 `skills/cf-verify-map/scripts/run-verify-map.mjs` CLI & Config Extensions
New CLI flags (backward compatible — omitting `--a11y` preserves exact v2.4.0–v3.5.0 behavior and exit codes):
```
node run-verify-map.mjs --map .memory/feature-map.md [options]
  --a11y                 Enable WCAG runtime accessibility verification
  --wcag-level <2.2|2.1> WCAG level for axe tags & target-size gate (default: "2.2")
  --allow-missing-axe    Run built-in checks without failing exit 3 when @axe-core/playwright is absent
```
- Unknown `--wcag-level` values -> exit `2` (`CONFIG_ERROR`).

**Target schema extensions inside ```` ```json feature-map ````:**
```ts
type ModalTriggerSpec = {
  triggerSelector: string;        // CSS/testid selector clicked to open modal
  modalSelector: string;          // CSS/testid selector of opened [role="dialog"] / modal
  closeKey?: string;              // default "Escape"
};

type FeatureTargetExtended = FeatureTarget & {
  a11y?: "strict" | "baseline" | "skip";   // default: "skip" when checkOverflow === false, else "strict"
  a11yModalTriggers?: ModalTriggerSpec[];  // max 5 per target; optional
};
```
- Validation errors (`validateConfig`, exit `2` `CONFIG_ERROR`):
  - `a11y` not in `{"strict", "baseline", "skip"}`
  - `a11yModalTriggers` non-array, length > 5, or missing non-empty string `triggerSelector` / `modalSelector`.

**Exit codes (preserving existing contract):**
- `0` `PASS`: All route + selector + console + network + overflow + (when `--a11y`) `a11y` checks passed.
- `1` `VERIFICATION_FAIL`: Any route/selector/overflow failure OR any blocking a11y defect.
- `2` `CONFIG_ERROR`: Invalid CLI flags or `feature-map` schema.
- `3` `PLAYWRIGHT_UNAVAILABLE` or `AXE_UNAVAILABLE`: Missing Playwright/Chromium, OR `--a11y` was passed without `@axe-core/playwright` installed in `cwd` and without `--allow-missing-axe`. (Even on `AXE_UNAVAILABLE`, built-in checks still run and are included in the JSON `results` before returning exit `3`.)

### 3.2 `skills/cf-verify-map/scripts/a11y-checks.mjs` (Zero-Dependency Runtime Oracles)
All color parsing, relative luminance, and alpha compositing **must** import `parseColor`, `compositeOver`, and `relativeLuminance` from `../../cf-design-tokens/scripts/generate-tokens.mjs` (or pass serialized computed styles to Node so Node runs the canonical math). Zero duplicated luminance/blending implementations.

#### 3.2.1 Ancestor-Walking Composite Contrast (`A11Y_CONTRAST_FAIL`)
For visible text-bearing leaf elements (bounded to max 400 elements per viewport in deterministic DOM order to keep runtime bounded):
1. Collect ancestor stack from `el` up to `document.documentElement`, recording each ancestor's `computedStyle.backgroundColor`, `opacity`, and `backgroundImage`.
2. If any element in the paint stack has a non-`none` `backgroundImage` (`url(...)` or `gradient`), mark contrast for `el` as `needsReview: true` (`reason: "BACKGROUND_IMAGE_OR_GRADIENT"`) rather than guessing.
3. Otherwise start from the nearest opaque ancestor color (defaulting to `#ffffff` at root if `html` and `body` are both transparent), then composite each translucent layer bottom-to-top using `compositeOver(layer, currentBg)` (applying element `opacity` to alpha).
4. Composite `computedStyle.color` over the resolved background if foreground alpha `< 1`.
5. Threshold: `3.0` for large text (`fontSize >= 24px` or `fontSize >= 18.66px && fontWeight >= 700`), else `4.5`.
6. Fail with `A11Y_CONTRAST_FAIL { selector, ratio, threshold, fgHex, effectiveBgHex }` if `ratio < threshold`.

#### 3.2.2 Keyboard Tab Walker (`strict` mode only)
1. **Tab progression & focus visibility:** Press `Tab` up to `maxSteps = 80` times (stopping early if focus wraps to `document.body` or repeats the first focusable element after completing a cycle).
   - Capture active element selector, bounding box, `outline`, `boxShadow`, and `borderColor` **before** and **after** `:focus-visible` focus (by comparing against unfocused state or blurred snapshot).
   - `A11Y_FOCUS_NOT_VISIBLE`: Focused element's computed outline/box-shadow/border/background did not change visibly (e.g., `outlineStyle === "none"` or `outlineWidth === "0px"` with identical `boxShadow` and `border`).
   - `A11Y_FOCUS_TRAP`: Focus stays locked on a non-modal element or cycles within <= 2 non-modal elements without reaching subsequent focusables.
   - `A11Y_FOCUS_OBSCURED` (WCAG 2.2 SC 2.4.11, when `wcagLevel === "2.2"`): After scrolling focused element into view if needed, call `document.elementFromPoint(cx, cy)` at the element's center (plus 4 inset corners); if every sampled point hits an unrelated ancestor/sticky overlay (neither the focused element nor its descendants/ancestors containing it as target), emit `A11Y_FOCUS_OBSCURED`.
2. **Modal trigger tests (`a11yModalTriggers`, when declared):**
   - Click `triggerSelector`, assert `modalSelector` becomes visible, press `Tab` up to 15 times and assert `document.activeElement` stays inside `modalSelector` (`A11Y_MODAL_TRAP_FAIL` if it escapes or never enters), press `closeKey` (`Escape`), and assert focus returns to `triggerSelector` or a valid visible element (`A11Y_MODAL_RESTORE_FAIL` if lost to `body`).

#### 3.2.3 WCAG 2.2 Target Size (`A11Y_TARGET_SIZE_FAIL`, `strict` + `wcagLevel === "2.2"`)
Inspect visible interactive controls (`button`, `input:not([type="hidden"])`, `select`, `textarea`, `[role="button"]`, `a[href]`):
- **Exemptions (per WCAG 2.2 SC 2.5.8):**
  1. Inline links: `a[href]` with `display === "inline"` inside text blocks (`p`, `li`, `dd`, `blockquote`, `td`, `span` with sibling text).
  2. Spacing exception: undersized target (`w < 24 || h < 24`) whose 24px-diameter bounding circle centered on its box does not intersect any other interactive target's bounding box or 24px spacing circle.
  3. Native browser-controlled `<input type="checkbox"|"radio">` only if styled without custom sizing? No—enforce `>= 24×24` or spacing clearance uniformly (or wrap with `<label>`). Wait: WCAG 2.2 SC 2.5.8 exempts UA-controlled default appearance only; checking clickable hit area including `<label>` for checkbox/radio prevents false positives.
- Non-exempt target with `width < 24 || height < 24` -> `A11Y_TARGET_SIZE_FAIL { selector, width, height }`.

#### 3.2.4 Labels, `aria-labelledby` & Document Checks (Fixes D3–D5)
- `A11Y_ORPHANED_CONTROL`: Visible `input:not([type="hidden"])`, `select`, `textarea` with no associated `<label>` (`labels.length === 0`), no non-empty `aria-label`, and no `aria-labelledby` whose space-separated IDs all exist in the document and resolve to non-empty text.
- `A11Y_DOC_LANG_MISSING`: `!document.documentElement.lang.trim()`.
- `A11Y_DOC_TITLE_MISSING`: `!document.title.trim()`.
- `A11Y_VIEWPORT_ZOOM_BLOCKED`: Parse `<meta name="viewport">` key/value pairs; fail if `user-scalable=no` / `user-scalable=0` OR `maximum-scale < 2`.
- `A11Y_REDUCED_MOTION_NOTE` (non-blocking info/warning): Check whether `document.styleSheets` (same-origin) contains any `@media (prefers-reduced-motion` rule when CSS animations/transitions or `<canvas>` elements are present, rather than reporting the browser's own `matchMedia` state (fixes D5).

#### 3.2.5 Pinned `@axe-core/playwright` Integration
- Loaded via `createRequire(path.join(path.resolve(cwd), '__cf_axe_resolver__.cjs'))('@axe-core/playwright')`.
- Tags: `wcagLevel === "2.2"` -> `['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']`; `wcagLevel === "2.1"` -> `['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']`.
- Mapping:
  - `violations` with `impact === 'critical' || impact === 'serious'` -> `A11Y_AXE_VIOLATION` (blocking).
  - `violations` with `impact === 'moderate' || impact === 'minor'` -> `warnings[]` (non-blocking).
  - `incomplete` -> `needsReview[]` (non-blocking, surfaced in report for human/Chrome DevTools inspection).

#### 3.2.6 JSON Report Shape Extension
When `--a11y` is passed, each item in `results[]` includes:
```ts
a11y: {
  mode: "strict" | "baseline" | "skip";
  wcagLevel: "2.2" | "2.1";
  axeStatus: "ran" | "unavailable" | "skipped";
  blocking: { code: string; selector?: string; detail: string; wcag?: string }[];
  warnings: { code: string; selector?: string; detail: string }[];
  needsReview: { code: string; selector?: string; detail: string }[];
  stats: { tabStopsChecked: number; modalsChecked: number; contrastElementsChecked: number };
}
```
When `--a11y` is **not** passed, `results[]` JSON output is **100% unchanged**.

### 3.3 `workflows/cf-qa-gate` Extension
- `workflows/cf-qa-gate/workflow.json`: add optional arg `"run_a11y_gate": { "type": "boolean", "default": false }` (`additionalProperties: false` preserved).
- `workflows/cf-qa-gate/workflow.py`: add `"run_a11y_gate"` to `_ALLOWED_ARG_KEYS`. When `run_a11y_gate is True` and `<target_dir>/.memory/feature-map.md` exists, invoke `node skills/cf-verify-map/scripts/run-verify-map.mjs --map .memory/feature-map.md --all-viewports --a11y` (`shell=False`, 60s timeout).
  - Exit `1` -> append `blocking` a11y defects to `blocking_defects` (`verdict = "BLOCK"`).
  - Exit `3` (`PLAYWRIGHT_UNAVAILABLE` / `AXE_UNAVAILABLE`) -> record a `non_blocking` note ("a11y runtime gate fell back to Chrome DevTools / browser diagnostic audit") and require `run_browser_audit` or `browser` subagent to cover it.
- `outputSchema` unchanged.

### 3.4 Diagnostic Reference & Rubric Updates
- **`skills/cf-qa-review/references/a11y-debugging.md`:**
  - Starts with `<!-- vendored-from: ChromeDevTools/chrome-devtools-mcp@dff6128:skills/a11y-debugging | license: Apache-2.0 | adapted: 2026-12-07 -->` and registered in `skills-lock.json` (`hooks/verify_skills_lock.py` passes exit `0`).
  - Explains how to pair `run-verify-map.mjs --a11y` (gate) with `chrome-devtools-plugin` (`take_snapshot`, `list_console_messages` `types: ["issue"]`, `lighthouse_audit` + `node -e` filter, `press_key` `Tab`) or `browser` subagent fallback for diagnosis.
  - Ships **corrected** browser snippets (ancestor-stack contrast warning about transparent/gradient backgrounds, `type="hidden"` + `aria-labelledby` ID-existence check, real viewport zoom parser, CSS `prefers-reduced-motion` rule inspection).
- **`skills/cf-eval/references/eval-rubric.md`:**
  - Update **Multi-Viewport & WCAG** row to `WCAG 2.2 AA` (incl. `24×24` target size, focus-not-obscured, `--a11y` runtime gate).
  - Add automatic fail trigger under **Oracle Honesty**: *"Marking contrast or accessibility PASS from a screenshot alone (`take_screenshot` visual guess) when composite contrast or `axe`/walker checks were skipped or failed."*
- **`rules/AGENTS.md` §5.2:**
  - Bump `WCAG 2.1 AA` -> `WCAG 2.2 AA`, add `24×24` target size & non-obscured focus, and require `cf-verify-map --a11y` on UI/route changes (kept ≤ 120 B delta so total file stays `<= 10,240 B`).

---

## 4. Database & State Changes
- **No database. No migrations.**
- `academy/package.json` adds `"@axe-core/playwright": "<exact-pinned-version>"` (`MPL-2.0`, unmodified `devDependency`, approved 2026-12-07). Zero new runtime dependencies in `academy/package.json` (`dependencies`) or plugin root.
- Academy `localStorage` (`completedLabIds`) accepts `"accessible-by-default-a11y-lab"` (schema unchanged).

---

## 5. UI/UX & Accessibility — Academy Course 13 `accessible-by-default`

### 5.1 Course Bundle (`academy/content/courses/accessible-by-default/course.json`)
- `number: 13`, `slug: "accessible-by-default"`, `level: "all-levels"`, `estimatedMinutes: 55`, `accentTone: "emerald"`, `threeScenePreset: "harness-constellation"`.
- `video`: `provider: "coming_soon"` using existing `VideoStage` empty/upcoming state (`posterSrc` omitted or allowlisted illustration).
- **7 Steps (ELI5 + Pro):**
  1. *The Tree, Not the Pixels* — accessibility tree (`take_snapshot`) vs visual DOM (`opacity: 0` vs `display: none` vs `aria-hidden="true"` vs `.sr-only`).
  2. *Oracle Honesty & Defect D1* — why naive contrast checkers read `transparent` as black, and how ancestor compositing fixes it (links the `a11y-oracle-lab` micro-lab).
  3. *Keyboard-Only Sprint & Focus Traps* — Tab order, `:focus-visible`, WCAG 2.2 `focus-not-obscured`, and modal `Escape` focus restoration.
  4. *The 15-Minute Screen Reader Pass* — practical VoiceOver/NVDA rotor checklist (landmarks, headings, form controls, live regions).
  5. *Reading an Axe + Walker Gate Report* — triaging `critical`/`serious` blockers vs `moderate` warnings vs `incomplete` human checks.
  6. *Shift-Left A11y in Specs* — encoding `a11y` & `a11yModalTriggers` in `plans/*-spec.md` and `.memory/feature-map.md`.
  7. *What Agents Can't Judge* — `alt`-text meaning (WCAG H37), logical reading order, error-message clarity, and cognitive load.
- **5 Prompt Vault Cards (`a11y-prompt-*`):**
  1. `a11y-prompt-spec-grill` (`skillRef: "cf-plan"`)
  2. `a11y-prompt-runtime-gate` (`skillRef: "cf-verify-map"`)
  3. `a11y-prompt-cdp-diagnose` (`skillRef: "cf-qa-review"`)
  4. `a11y-prompt-keyboard-modal` (`skillRef: "cf-qa-review"`)
  5. `a11y-prompt-oracle-audit` (`skillRef: "cf-eval"`)
- **Dogfood Proof Gallery (Step 5 or Step 6 `proofGallery`):** Real artifacts captured from running `cf-verify-map --a11y` on `academy/` (`BLOCK → fix → SHIP`), plus downloadable/copyable "15-Minute Manual A11y Pass" checklist inside Step 4's `actionChecklist`/`codeSnippet`.

### 5.2 New Micro-Lab Kind `a11y-oracle-lab`
```ts
export const A11yHidingCaseSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/).max(60),
  cssRule: z.string().min(1).max(120),
  visibleOnScreen: z.boolean(),
  inAccessibilityTree: z.boolean(),
  inTabOrder: z.boolean(),
  explanation: z.string().min(1).max(280),
});

export const A11yContrastOracleCaseSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/).max(60),
  label: z.string().min(1).max(100),
  textHex: z.string().regex(/^#[0-9A-Fa-f]{6}$/),
  elementBgCss: z.string().min(1).max(60),          // e.g. "rgba(0, 0, 0, 0)"
  ancestorBgHex: z.string().regex(/^#[0-9A-Fa-f]{6}$/),
  fillAlpha: z.number().min(0).max(1),
  fillHex: z.string().regex(/^#[0-9A-Fa-f]{6}$/),
  naiveRatio: z.number().min(1).max(21),            // e.g. D1 wrong ratio
});

export const A11yTriageItemSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/).max(60),
  finding: z.string().min(1).max(180),
  source: z.enum(["axe-serious", "axe-incomplete", "walker", "human-review"]),
  expectedVerdict: z.enum(["blocker", "fix-next", "needs-human"]),
  rationale: z.string().min(1).max(280),
});

export const A11yOracleLabSchema = MicroLabBaseSchema.extend({
  kind: z.literal("a11y-oracle-lab"),
  hidingCases: z.array(A11yHidingCaseSchema).min(3).max(5),
  contrastCases: z.array(A11yContrastOracleCaseSchema).min(2).max(4),
  triageItems: z.array(A11yTriageItemSchema).min(3).max(6),
});
```
- **Pure Engine (`academy/src/lib/micro-lab-engine.ts`):** `evaluateA11yOracleLab(lab, state)` computes real composite contrast (reusing existing `compositeOver` + `contrastFromLuminance` / `parseHexColor` in `micro-lab-engine.ts`), compares hiding predictions against `inAccessibilityTree`/`inTabOrder`, grades triage verdicts, and returns deterministic pass/score (`passed` when hiding predictions, D1 oracle diagnosis, and triage all pass).
- **UI (`InteractiveMicroLab.tsx`) & Accessibility (WCAG 2.2 AA):**
  - 3 interactive tabs/panels inside `[data-testid="a11y-oracle-lab"]` using proper `role="group"` + `aria-pressed` (per `eval-rubric.md` §2.3, avoiding invalid `role="tablist"` button nesting!), native `<label>` controls, `:focus-visible` focus rings, `>= 24×24` touch targets (`min-h-11`), `aria-live="polite"` score updates, and icon + text verdicts (never color alone).
  - Fixed-height layout blocks to prevent CLS across `375px`, `768px`, and `1440px`.
- **`data-testid` Contract (to sync into `.memory/feature-map.md` §2):**
  `course-card-accessible-by-default`, `a11y-oracle-lab`, `a11y-lab-hiding-<id>`, `a11y-lab-contrast-<id>`, `a11y-lab-triage-<id>`, `a11y-lab-score`, `a11y-lab-complete`.
- **Golden Happy Path:** Open `/#courses` -> click `[data-testid="course-card-accessible-by-default"]` -> `[data-testid="a11y-oracle-lab"]` renders -> predict hiding modes, inspect D1 naive vs composite contrast, triage items -> score reaches 100% and `[data-testid="a11y-lab-complete"]` persists `accessible-by-default-a11y-lab` in `completedLabIds`.

---

## 6. Security, Scalability & Testing Checklist
- **No shell interpolation:** `run-verify-map.mjs` uses Playwright APIs directly; `workflows/cf-qa-gate/workflow.py` uses `subprocess.run([...], shell=False)` with regex/path-confined arguments.
- **No SSRF / path traversal:** Existing `assertSameOriginPath`, `isLocalhostUrl`, and `buildSafeScreenshotPath` guards apply identically to `--a11y` runs.
- **Supply chain:** `@axe-core/playwright` is exact-pinned in `academy/package.json`, audited with `pnpm audit --audit-level=high`, unmodified (`MPL-2.0`), and resolved strictly from `cwd` (`createRequire`). `skills/cf-qa-review/references/a11y-debugging.md` is hash-pinned in `skills-lock.json` (`verify_skills_lock.py`).
- **Timeouts & bounds:** Tab walker capped at `80` steps; modal walker capped at `15` Tab steps; contrast DOM scan capped at `400` text leaves per viewport; `cf-qa-gate` subprocess capped at `60s`.
- **Deterministic tests:**
  - `skills/cf-verify-map/scripts/a11y-checks.test.mjs`: local HTTP fixture server serving planted-defect HTML pages (`transparent-bg.html`, `glass-backdrop.html`, `focus-trap.html`, `obscured-focus.html`, `modal-trap.html`, `small-targets.html`, `orphaned-inputs.html`, `bad-viewport.html`, `clean-22aa.html`) + mocked `axe-core` resolver + real `AXE_UNAVAILABLE` exit `3` & `--allow-missing-axe` tests.
  - `hooks/test_phase2_sidecar_workflows.py` (or dedicated workflow test): `run_a11y_gate` arg validation, `BLOCK` propagation, exit `3` fallback note.
  - `academy/tests/a11y-course.test.tsx`: `A11yOracleLabSchema` valid/invalid cases, `evaluateA11yOracleLab` parity with `a11y-checks.mjs` contrast math, keyboard interaction, `aria-live` announcement, 100% skill traceability, and `CourseSchema` parsing across all 14 courses (`00–13`).

---

## 7. Selective Autonomy & Verification Oracles
| Task | Mode | Why | Oracle |
|---|---|---|---|
| ADR-0014, `rules/AGENTS.md` WCAG 2.2 AA bump, `skills-lock.json` hash update | **Human-Lit** | Normative rules, architecture, supply-chain lock | S6, S7, S8 + human sign-off |
| `@axe-core/playwright` install in `academy/package.json` | **Human-Lit** | MPL-2.0 dependency addition | HITL approval + `pnpm audit --audit-level=high` (S9) |
| `workflows/cf-qa-gate` `run_a11y_gate` edits | **Human-Lit** | Changes Stage 4 ship/block contract | S4, S5 + `cf-reviewer` |
| `a11y-checks.mjs` + `run-verify-map.mjs --a11y` + fixtures | Lights-Out | Crisp planted-defect fixture oracles | S1, S2, S3 |
| `cf-qa-review/references/a11y-debugging.md`, `eval-rubric.md`, skill/agent doc updates | Lights-Out | Verified by `verify_skills_lock.py` & `check_docs_sync.py` | S6, S7 |
| Course 13 bundle, `A11yOracleLabSchema`, engine, UI, emblem, dogfood fixes | Lights-Out | Zod + Vitest + `verify-stack.sh` + `verify:map --a11y` | S9, S10 |

**Pre-merge verification sequence (sequential, avoiding concurrent `coverage/.tmp` races):**
```bash
node --test skills/cf-verify-map/scripts/*.test.mjs skills/cf-design-tokens/scripts/*.test.mjs skills/cf-threejs-craft/scripts/threejs.test.mjs skills/cf-geo-seo/scripts/geo-seo.test.mjs \
 && python3 -m unittest discover -s hooks -p "test_*.py" \
 && ruff check hooks/ sidecars/ workflows/ skills/cf-rewind/ scripts/ \
 && python3 workflows/validate_workflows.py --json \
 && python3 hooks/verify_skills_lock.py --json \
 && python3 scripts/check_docs_sync.py --changed \
 && (cd academy && pnpm run sync:resources && bash ../skills/cf-next-verify/scripts/verify-stack.sh . --coverage && pnpm audit --audit-level=high) \
 && (cd academy && pnpm run verify:map -- --a11y)
```
Followed by decoupled `cf-reviewer` (`cf-eval` dual-axis) + 3-viewport `browser` QA -> `.memory/qa-report.md` (`SHIP`).

---

## 8. Atomic Task Breakdown (Task 0 + Non-Overlapping Partitions, ≤ 4 Concurrent Workers)

### Execution Order
1. **Task 0 (Coordinator, sequential, Human-Lit):** Rebase onto `v3.5.0` merge commit; install pinned `@axe-core/playwright` in `academy/` (HITL-approved); accept ADR-0014; add `A11yOracleLabSchema` to `academy/src/lib/schemas.ts`; create planted-defect HTML fixtures under `skills/cf-verify-map/scripts/fixtures/`.
2. **Parallel Wave (disjoint ownership):** P1 (`cf-backend`: runtime gate) ∥ P2 (`cf-backend`: `cf-qa-gate` workflow) ∥ P3 (Docs & References) ∥ P4 (`cf-frontend`: Course 13 + `a11y-oracle-lab`).
3. **Dogfood & Remediation Pass:** Run `cd academy && pnpm run verify:map -- --a11y`, fix any real Academy WCAG 2.2 AA findings, and capture Course 13's `BLOCK → fix → SHIP` Proof artifacts.
4. **Coordinator Synthesis:** Regenerate `skills-lock.json` (`verify_skills_lock.py --update`), run `python3 scripts/check_docs_sync.py --write`, update `plugin.json` (`3.6.0`), `README.md`, `rules/AGENTS.md` §5.2 (`<= 10,240 B`), `.memory/{architecture,feature-map,tasks}.md`, and run `cd academy && pnpm run sync:resources`.
5. **Verification Wave:** P5 (`cf-tester`) -> Stage 4 (`cf-reviewer` + `browser` across 375/768/1440px).

### File Ownership Matrix
| Phase / Worker | Exclusive files (create/edit) | Forbidden |
|---|---|---|
| **Task 0 — Coordinator** | `.memory/decisions/0014-*.md`; `academy/package.json` + `academy/pnpm-lock.yaml` (pinned `@axe-core/playwright`); `academy/src/lib/schemas.ts`; `skills/cf-verify-map/scripts/fixtures/*` | All scripts, hooks, workflows, components, courses |
| **P1 — `cf-backend` (Runtime Gate)** | `skills/cf-verify-map/scripts/{a11y-checks.mjs,run-verify-map.mjs,a11y-checks.test.mjs,test_run_verify_map.mjs}` | `skills/cf-design-tokens/**` (read/import only), `workflows/**`, `academy/**` |
| **P2 — `cf-backend` (QA Workflow)** | `workflows/cf-qa-gate/{workflow.json,workflow.py}`; `hooks/test_qa_gate_a11y.py` | `skills/**`, `academy/**`, `hooks.json` |
| **P3 — Docs & References** | `skills/cf-qa-review/references/a11y-debugging.md`; `skills/cf-qa-review/SKILL.md`; `skills/cf-verify-map/SKILL.md`; `skills/cf-verify-map/resources/feature-map-template.md`; `skills/cf-eval/references/eval-rubric.md`; `skills/cf-plan/SKILL.md`; `agents/cf-frontend.md` | Scripts, `skills-lock.json` (Coordinator), `rules/**`, `plugin.json`, `academy/**` |
| **P4 — `cf-frontend` (Academy)** | `academy/content/courses/accessible-by-default/course.json`; `academy/src/lib/micro-lab-engine.ts`; `academy/src/components/{InteractiveMicroLab,CourseEmblem}.tsx` | `academy/src/lib/schemas.ts`, `academy/tests/**`, `generated-repo-manifest.json`, plugin files |
| **Coordinator Synthesis** | `skills-lock.json`; `plugin.json` (`3.6.0`); `README.md`; `rules/AGENTS.md` (§5.2); `.memory/{architecture,feature-map,tasks}.md`; `sync:resources` | — |
| **P5 — `cf-tester`** | `academy/tests/a11y-course.test.tsx` | All source files (reports defects only) |
| **Stage 4 — `cf-reviewer` + `browser`** | `.memory/qa-report.md` | Everything else |

---

## 9. Stage 2 Senior Engineer Sign-Off Gate

- [x] **Self-contained:** Spec defines exact CLI flags, exit codes (`0`/`1`/`2`/`3`), WCAG 2.2 AA rules/exemptions, JSON report extension, `a11y-oracle-lab` schema, and Course 13 structure with zero implicit assumptions.
- [x] **Contracts & supply chain:** `@axe-core/playwright` (`MPL-2.0`) stays pinned & unmodified in target apps only; `a11y-debugging.md` is hash-locked in `skills-lock.json`; `a11y-checks.mjs` reuses `generate-tokens.mjs` color math.
- [x] **Non-overlapping partitions:** Task 0 + P1–P4 + P5 have disjoint file ownership (§8), keeping concurrency <= 4 and `rules/AGENTS.md <= 10,240 B`.
- [x] **Senior engineer approval to lock: Ralph — 2026-12-07 (locked).** ADR-0014 accepted; implementation queued for `v3.6.0` after `v3.3.0`–`v3.5.0` merge.
