<!-- vendored-from: ChromeDevTools/chrome-devtools-mcp@dff6128:skills/a11y-debugging | license: Apache-2.0 | adapted: 2026-12-07 -->

> **Adapted for Code Factory:** On-demand diagnostic reference for `cf-qa-review` and `cf-verify-map` (not a standalone top-level skill; no YAML front matter). Workflow patterns and `chrome-devtools-plugin` orchestration are adapted from `ChromeDevTools/chrome-devtools-mcp@dff6128` (`skills/a11y-debugging/SKILL.md` and `references/a11y-snippets.md`, Apache License 2.0). Code Factory changes: pairs live diagnosis with the deterministic `run-verify-map.mjs --a11y` WCAG 2.2 AA gate, remediates upstream snippet defects **D1–D7** (ancestor-composited contrast with transparent/gradient handling, `type="hidden"` + `aria-labelledby` ID verification, real viewport zoom parsing, CSS `prefers-reduced-motion` rule inspection, and `24×24` WCAG 2.2 SC 2.5.8 target gate vs. `48×48` advisory UX), and adds an Oracle Honesty guard against screenshot-only contrast claims.

# Accessibility Runtime Gate & Live Diagnosis (`a11y-debugging`)

Use a two-layer **WCAG 2.2 AA** verification loop: run the deterministic runtime gate first (`cf-verify-map --a11y`), then route any failing selector, `AXE_UNAVAILABLE` exit `3`, or `needsReview` finding into live diagnosis with `chrome-devtools-plugin` (or the Antigravity `browser` subagent fallback).

## 1. Pairing Deterministic Gate + Live Diagnosis

### Step A — Run the Deterministic Gate (`run-verify-map.mjs --a11y`)

Run from the workspace/package directory that owns `node_modules`:

```bash
node "<plugin-root>/skills/cf-verify-map/scripts/run-verify-map.mjs" \
  --map .memory/feature-map.md \
  --all-viewports \
  --a11y \
  [--wcag-level 2.2|2.1] \
  [--allow-missing-axe]
```

Or invoke Stage 4 QA via `workflows/cf-qa-gate/workflow.py` with `"run_a11y_gate": true`.

- **Exit `0` (`PASS`):** Route, selector, network, overflow, built-in `a11y-checks.mjs`, and `@axe-core/playwright` (`critical`/`serious`) all passed. Still inspect `warnings[]`, `needsReview[]` (e.g., `incomplete` Axe rules or `BACKGROUND_IMAGE_OR_GRADIENT` contrast cases), and human-judgment criteria below.
- **Exit `1` (`VERIFICATION_FAIL`):** Blocking defects detected (`A11Y_AXE_VIOLATION`, `A11Y_CONTRAST_FAIL`, `A11Y_FOCUS_NOT_VISIBLE`, `A11Y_FOCUS_TRAP`, `A11Y_FOCUS_OBSCURED`, `A11Y_MODAL_TRAP_FAIL`, `A11Y_MODAL_RESTORE_FAIL`, `A11Y_TARGET_SIZE_FAIL`, `A11Y_ORPHANED_CONTROL`, `A11Y_VIEWPORT_ZOOM_BLOCKED`, `A11Y_DOC_LANG_MISSING`, `A11Y_DOC_TITLE_MISSING`). Feed each failing `route`, `viewport`, and `selector` directly into Step B.
- **Exit `2` (`CONFIG_ERROR`):** Invalid `--wcag-level` or malformed `a11y` (`"strict" | "baseline" | "skip"`) / `a11yModalTriggers` fields in `.memory/feature-map.md`.
- **Exit `3` (`PLAYWRIGHT_UNAVAILABLE` / `AXE_UNAVAILABLE`):** Playwright/Chromium is absent, OR `@axe-core/playwright` is not installed in `cwd` and `--allow-missing-axe` was omitted. On `AXE_UNAVAILABLE`, `run-verify-map.mjs --a11y` still executes the built-in `a11y-checks.mjs` suite and prints its JSON `results[]` before returning `3`. **Do not** install packages silently—diagnose live with Step B.

### Step B — Live Diagnosis (`chrome-devtools-plugin` or `browser` Fallback)

- **Page Targeting:** Obtain `pageId` from `list_pages` or `new_page` and pass it to every page-scoped tool (`take_snapshot`, `list_console_messages`, `evaluate_script`, `press_key`, `take_screenshot`, `lighthouse_audit`). When `chrome-devtools-plugin` MCP tools are unavailable, delegate the same checks to Antigravity's `browser` subagent at `375px`, `768px`, and `1440px`.
- **Accessibility Tree vs. DOM (`take_snapshot`):** `take_snapshot` inspects the live accessibility tree—what assistive tech reads. Compare hiding techniques carefully:
  - `opacity: 0` often leaves elements visible in the accessibility tree and keyboard Tab order.
  - `display: none` and `visibility: hidden` remove elements from both rendering and the accessibility tree.
  - `aria-hidden="true"` removes elements from the accessibility tree while potentially leaving interactive descendants focusable (focus trap/ghost-focus defect).
  - `.sr-only` hides visually while preserving accessible name and structure.
  Verify heading order (`h1` -> `h2` -> `h3` without skipped levels) and compare snapshot order against `take_screenshot` layout order to catch CSS positioning mismatches.
- **Native Chrome Issues (`list_console_messages`):** Call `list_console_messages` with `types: ["issue"]` and `includePreservedMessages: true` to capture Chrome's native accessibility warnings (missing form labels, invalid ARIA, low contrast) from initial load onward.
- **Lighthouse Audit (`lighthouse_audit` + `node -e` filter):** Run `lighthouse_audit` with `mode: "navigation"` and `outputDirPath` (e.g., a scratch directory). Never load the full JSON into model context—extract only failing audits:
  ```bash
  node -e "const r=require('./report.json'); Object.values(r.audits).filter(a=>a.score!==null && a.score<1).forEach(a=>console.log(JSON.stringify({id:a.id, title:a.title, items:a.details?.items})))"
  ```
- **Keyboard & Modal Probing (`press_key` + `take_snapshot`):** Step through controls with `press_key` (`"Tab"`, `"Shift+Tab"`, `"Escape"`), checking `take_snapshot` to confirm focus advances predictably, `:focus-visible` indicators render clearly, sticky bars do not obscure focused elements (WCAG 2.2 SC 2.4.11), and `[role="dialog"]` modals trap Tab and restore focus to the trigger on `Escape`.

### Oracle Honesty & Human Judgment Boundaries

- **Never visual-guess contrast from screenshots:** `take_screenshot` is strictly for layout, reading-order, and sticky-overlap diagnosis. Marking contrast or accessibility `PASS` from a screenshot alone when composite contrast or `axe`/walker checks were skipped or failed is an **automatic Trajectory FAIL** in `skills/cf-eval/references/eval-rubric.md`. When text sits on gradients or photos (`BACKGROUND_IMAGE_OR_GRADIENT`), verify `x-cf-backdrop` stops or sample the lightest/darkest pixels programmatically.
- **Human judgment (~45–55% of WCAG issues automation misses):** Automated checks cannot judge whether `alt` text conveys real image intent (WCAG H37), whether DOM order matches logical narrative order, whether form errors explain how to recover, whether `aria-live` regions announce updates clearly without noise, or whether cognitive load is reasonable.

---

## 2. Corrected Browser Snippets (`evaluate_script`)

These snippets fix upstream defects **D1–D6**. Pass an element's `uid` from `take_snapshot` for element-scoped functions (`Check Color Contrast`, `Measure Target Size`), or run document-scoped snippets with no element argument.

### 2.1 Check Color Contrast — Ancestor-Stack Composite (Fixes D1 & D2)

**Why upstream failed:** Upstream parsed `rgba(0, 0, 0, 0)` (`transparent`) as opaque black `[0, 0, 0]`, ignored ancestor backgrounds and `opacity`, ignored `background-image`/gradients, and defaulted unrecognized CSS colors to white.  
**Fix:** Walks ancestors up to `<html>`, flags `backgroundImage !== 'none'` or non-sRGB colors as `needsReview: true`, composites translucent layers bottom-to-top over the opaque backdrop (default `#ffffff`), accounts for `opacity` and foreground alpha, and checks `3.0:1` for large text (`>= 24px`, or `>= 18.66px` bold) vs. `4.5:1` for normal text.

```js
el => {
  function parseRgba(str) {
    if (!str || typeof str !== 'string') return null;
    const s = str.trim().toLowerCase();
    if (s === 'transparent') return { r: 0, g: 0, b: 0, a: 0 };
    const comma = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*(?:,\s*([\d.]+)(%?)\s*)?\)$/i.exec(s);
    const space = /^rgba?\(\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)\s*(?:\/\s*([\d.]+)(%?)\s*)?\)$/i.exec(s);
    const m = comma || space;
    if (!m) return null;
    let a = m[4] === undefined ? 1 : Number(m[4]);
    if (m[5] === '%') a /= 100;
    return { r: Number(m[1]), g: Number(m[2]), b: Number(m[3]), a };
  }

  function compositeOver(fg, bg) {
    const a = fg.a ?? 1;
    return {
      r: fg.r * a + bg.r * (1 - a),
      g: fg.g * a + bg.g * (1 - a),
      b: fg.b * a + bg.b * (1 - a),
      a: 1,
    };
  }

  function luminance({ r, g, b }) {
    const ch = c => {
      const s = c / 255;
      return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
    };
    return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(b);
  }

  const stack = [];
  for (let cur = el; cur && cur.nodeType === 1; cur = cur.parentElement) {
    const st = window.getComputedStyle(cur);
    stack.push({
      tag: cur.tagName.toLowerCase(),
      bgColor: st.backgroundColor,
      bgImage: st.backgroundImage,
      opacity: Number(st.opacity ?? 1),
    });
  }

  const bgImageHit = stack.find(layer => layer.bgImage && layer.bgImage !== 'none');
  if (bgImageHit) {
    return {
      needsReview: true,
      reason: 'BACKGROUND_IMAGE_OR_GRADIENT',
      layer: bgImageHit.tag,
      backgroundImage: bgImageHit.bgImage,
      warning: 'Gradient or background-image detected; verify x-cf-backdrop stops instead of relying on backgroundColor or screenshots.',
    };
  }

  let effectiveBg = { r: 255, g: 255, b: 255, a: 1 };
  for (let i = stack.length - 1; i >= 0; i -= 1) {
    const parsed = parseRgba(stack[i].bgColor);
    if (!parsed) {
      return {
        needsReview: true,
        reason: 'UNPARSEABLE_COLOR',
        raw: stack[i].bgColor,
        warning: 'Non-sRGB computed color; verify tokens or Axe rather than assuming opaque white.',
      };
    }
    const alpha = parsed.a * stack[i].opacity;
    if (alpha > 0) {
      effectiveBg = compositeOver({ ...parsed, a: alpha }, effectiveBg);
    }
  }

  const elStyle = window.getComputedStyle(el);
  const fgParsed = parseRgba(elStyle.color);
  if (!fgParsed) {
    return { needsReview: true, reason: 'UNPARSEABLE_COLOR', raw: elStyle.color };
  }
  const fgAlpha = fgParsed.a * Number(elStyle.opacity ?? 1);
  const effectiveFg = fgAlpha < 1 ? compositeOver({ ...fgParsed, a: fgAlpha }, effectiveBg) : fgParsed;

  const l1 = luminance(effectiveFg);
  const l2 = luminance(effectiveBg);
  const ratio = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);

  const fontSize = parseFloat(elStyle.fontSize) || 16;
  const weight = elStyle.fontWeight === 'bold' ? 700 : parseFloat(elStyle.fontWeight) || 400;
  const isLargeText = fontSize >= 24 || (fontSize >= 18.66 && weight >= 700);
  const threshold = isLargeText ? 3.0 : 4.5;

  return {
    needsReview: false,
    color: elStyle.color,
    effectiveBackground: `rgb(${Math.round(effectiveBg.r)}, ${Math.round(effectiveBg.g)}, ${Math.round(effectiveBg.b)})`,
    contrastRatio: Number(ratio.toFixed(2)),
    threshold,
    isLargeText,
    pass: ratio >= threshold,
  };
}
```

### 2.2 Find Orphaned Form Controls (Fixes D3)

**Why upstream failed:** Flagged `input[type="hidden"]`, broke on unescaped `id` selectors, and accepted dangling `aria-labelledby="nonexistent-id"` strings without verifying target elements exist with text.  
**Fix:** Skips `type="hidden"` and hidden controls, escapes `id` with `CSS.escape`, requires non-empty `<label>` / `aria-label` text, and verifies every space-separated `aria-labelledby` ID exists and has non-empty text.

```js
() => {
  const orphans = [];
  for (const el of document.querySelectorAll('input:not([type="hidden"]), select, textarea')) {
    const st = window.getComputedStyle(el);
    if (st.display === 'none' || st.visibility === 'hidden' || el.getClientRects().length === 0) {
      continue;
    }
    const hasNativeLabel =
      (el.labels && Array.from(el.labels).some(l => l.textContent.trim().length > 0)) ||
      (el.id &&
        Array.from(document.querySelectorAll(`label[for="${CSS.escape(el.id)}"]`))
          .some(l => l.textContent.trim().length > 0)) ||
      Boolean(el.closest('label')?.textContent?.trim());

    const hasAriaLabel = Boolean((el.getAttribute('aria-label') || '').trim());

    const labelledByRaw = (el.getAttribute('aria-labelledby') || '').trim();
    const labelledByIds = labelledByRaw ? labelledByRaw.split(/\s+/) : [];
    const brokenIds = labelledByIds.filter(id => {
      const ref = document.getElementById(id);
      return !ref || !ref.textContent.trim();
    });
    const hasValidLabelledBy = labelledByIds.length > 0 && brokenIds.length === 0;

    if (!hasNativeLabel && !hasAriaLabel && !hasValidLabelledBy) {
      orphans.push({
        tag: el.tagName.toLowerCase(),
        type: el.getAttribute('type') || null,
        id: el.id || null,
        name: el.getAttribute('name') || null,
        brokenAriaLabelledByIds: brokenIds,
      });
    }
  }
  return orphans;
}
```

### 2.3 Global Page Checks — Viewport Zoom Parser & CSS `prefers-reduced-motion` (Fixes D4 & D5)

**Why upstream failed:** Returned raw `<meta name="viewport">` text without checking `user-scalable=no`/`0` or `maximum-scale < 2` (D4), and checked the tester browser's `matchMedia` setting rather than whether the page stylesheets define `@media (prefers-reduced-motion)` rules (D5).  
**Fix:** Parses viewport directives numerically and scans accessible CSS rules for `@media (prefers-reduced-motion)` alongside active animated/canvas elements.

```js
() => {
  const lang = (document.documentElement.lang || '').trim();
  const title = (document.title || '').trim();

  const vpMeta = document.querySelector('meta[name="viewport"]');
  const vpContent = vpMeta ? (vpMeta.getAttribute('content') || '').trim() : '';
  const directives = Object.create(null);
  const zoomBlockReasons = [];
  if (vpContent) {
    for (const part of vpContent.split(/[,;\s]+/)) {
      const eq = part.indexOf('=');
      if (eq === -1) continue;
      directives[part.slice(0, eq).trim().toLowerCase()] = part.slice(eq + 1).trim().toLowerCase();
    }
    if (['no', '0', 'false'].includes(directives['user-scalable'])) {
      zoomBlockReasons.push(`user-scalable=${directives['user-scalable']}`);
    }
    if (directives['maximum-scale'] !== undefined) {
      const maxScale = Number(directives['maximum-scale']);
      if (Number.isFinite(maxScale) && maxScale < 2) {
        zoomBlockReasons.push(`maximum-scale=${maxScale} (< 2)`);
      }
    }
  }

  let reducedMotionRules = 0;
  let crossOriginSheetsSkipped = 0;
  function scanRules(rules) {
    for (const rule of rules) {
      if (
        rule.type === CSSRule.MEDIA_RULE &&
        /prefers-reduced-motion/i.test(rule.conditionText || rule.media?.mediaText || '')
      ) {
        reducedMotionRules += 1;
      }
      if (rule.cssRules) scanRules(rule.cssRules);
    }
  }
  for (const sheet of Array.from(document.styleSheets)) {
    try {
      if (sheet.cssRules) scanRules(sheet.cssRules);
    } catch {
      crossOriginSheetsSkipped += 1;
    }
  }

  const hasCanvas = document.querySelectorAll('canvas').length > 0;
  let animatedElements = 0;
  for (const node of Array.from(document.querySelectorAll('*')).slice(0, 500)) {
    const st = window.getComputedStyle(node);
    if ((st.animationName && st.animationName !== 'none') || (st.transitionDuration && st.transitionDuration !== '0s')) {
      animatedElements += 1;
    }
  }

  return {
    lang: lang || null,
    langMissing: !lang,
    title: title || null,
    titleMissing: !title,
    viewport: {
      present: Boolean(vpMeta),
      content: vpContent || null,
      zoomBlocked: zoomBlockReasons.length > 0,
      reasons: zoomBlockReasons,
    },
    reducedMotionSupport: {
      cssMediaRulesFound: reducedMotionRules,
      crossOriginSheetsSkipped,
      hasAnimatedElementsOrCanvas: animatedElements > 0 || hasCanvas,
      needsManualMotionCheck: (animatedElements > 0 || hasCanvas) && reducedMotionRules === 0,
    },
  };
}
```

### 2.4 Measure Target Size — WCAG 2.2 SC 2.5.8 `24×24` Gate vs. `48×48` Advisory UX (Fixes D6)

- **Deterministic gate (`A11Y_TARGET_SIZE_FAIL`):** **WCAG 2.2 SC 2.5.8** requires `>= 24×24` CSS px for interactive controls, exempting inline prose links (`display: inline` inside text blocks) and undersized targets whose 24px-diameter bounding circle does not intersect any other interactive target's box or 24px circle.
- **Advisory UX targets:** Code Factory's `--touch-target-min` (`44×44` CSS px on touch viewports) and web.dev's `48×48` CSS px guideline remain **advisory UX recommendations**, not WCAG 2.2 AA failure thresholds on compact desktop controls.

```js
el => {
  const rect = el.getBoundingClientRect();
  const st = window.getComputedStyle(el);
  const meetsWcag22Min24 = rect.width >= 24 && rect.height >= 24;
  const isInlineProseLink =
    el.tagName === 'A' &&
    st.display === 'inline' &&
    Boolean(el.closest('p, li, dd, blockquote, td, figcaption'));

  let spacingExempt24 = false;
  if (!meetsWcag22Min24 && !isInlineProseLink) {
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const r = 12;
    const others = document.querySelectorAll('button, input:not([type="hidden"]), select, textarea, [role="button"], a[href]');
    let intersects = false;
    for (const other of others) {
      if (other === el || other.contains(el) || el.contains(other)) continue;
      const oRect = other.getBoundingClientRect();
      if (oRect.width === 0 && oRect.height === 0) continue;
      const nearX = Math.max(oRect.left, Math.min(cx, oRect.right));
      const nearY = Math.max(oRect.top, Math.min(cy, oRect.bottom));
      const distBox = Math.hypot(cx - nearX, cy - nearY);
      const ocx = oRect.left + oRect.width / 2;
      const ocy = oRect.top + oRect.height / 2;
      const otherUndersized = oRect.width < 24 || oRect.height < 24;
      if (distBox < r || (otherUndersized && Math.hypot(cx - ocx, cy - ocy) < 24)) {
        intersects = true;
        break;
      }
    }
    spacingExempt24 = !intersects;
  }

  return {
    width: Number(rect.width.toFixed(1)),
    height: Number(rect.height.toFixed(1)),
    wcag22Gate24Pass: meetsWcag22Min24 || isInlineProseLink || spacingExempt24,
    exemptReason: isInlineProseLink ? 'inline-prose-link' : spacingExempt24 ? '24px-spacing-clearance' : null,
    advisoryTouch44Pass: rect.width >= 44 && rect.height >= 44,
    advisoryWebDev48Pass: rect.width >= 48 && rect.height >= 48,
  };
}
```

### 2.5 Active Focus Visibility & Obscured Focus Check (WCAG 2.2 SC 2.4.7 & SC 2.4.11)

Run immediately after `press_key` (`"Tab"`) to diagnose `A11Y_FOCUS_NOT_VISIBLE` or `A11Y_FOCUS_OBSCURED` live:

```js
() => {
  const el = document.activeElement;
  if (!el || el === document.body || el === document.documentElement) {
    return { activeElement: null, focusObscured: false };
  }
  const st = window.getComputedStyle(el);
  const rect = el.getBoundingClientRect();
  const points = [
    [rect.left + rect.width / 2, rect.top + rect.height / 2],
    [rect.left + 2, rect.top + 2],
    [rect.right - 2, rect.top + 2],
    [rect.left + 2, rect.bottom - 2],
    [rect.right - 2, rect.bottom - 2],
  ];
  const hitTags = points.map(([x, y]) => {
    const hit = document.elementFromPoint(x, y);
    const visible = Boolean(hit && (hit === el || el.contains(hit) || hit.contains(el)));
    return { visible, hitTag: hit ? hit.tagName.toLowerCase() : null };
  });
  return {
    tag: el.tagName.toLowerCase(),
    id: el.id || null,
    outline: `${st.outlineWidth} ${st.outlineStyle} ${st.outlineColor}`,
    boxShadow: st.boxShadow,
    focusObscured: hitTags.every(p => !p.visible),
    sampleHits: hitTags,
  };
}
```
