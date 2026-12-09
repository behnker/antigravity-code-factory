/**
 * Enterprise Code Factory — Zero-Dependency Runtime Accessibility Oracles
 *
 * Implements WCAG 2.2 AA / 2.1 AA deterministic runtime checks:
 *  - Ancestor-walking alpha-composited contrast (reusing generate-tokens.mjs math)
 *  - Keyboard Tab walker (:focus-visible delta, focus traps, WCAG 2.2 focus-not-obscured)
 *  - Modal trigger trap & focus restoration checks
 *  - WCAG 2.2 SC 2.5.8 target size (>= 24x24px with inline & spacing exemptions)
 *  - Label / aria-labelledby ID-ref resolution & document checks
 *  - Optional @axe-core/playwright integration
 */

import {
  compositeOver,
  parseColor,
  relativeLuminance,
} from '../../cf-design-tokens/scripts/generate-tokens.mjs';

const MAX_CONTRAST_ELEMENTS = 400;
const MAX_TAB_STEPS = 80;
const MAX_MODAL_TAB_STEPS = 15;

export const WCAG_TAGS = Object.freeze({
  '2.2': ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'],
  '2.1': ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'],
});

function rgbToHex({ r, g, b }) {
  const toHex = (n) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

function safeParseColor(str) {
  try {
    return parseColor(str);
  } catch {
    return null;
  }
}

/**
 * Computes ancestor-composited contrast for serialized DOM text leaves using
 * canonical parseColor / compositeOver / relativeLuminance from generate-tokens.mjs.
 */
export function evaluateCompositeContrast(elements) {
  const blocking = [];
  const needsReview = [];

  for (const item of elements) {
    const hasBgImage = item.stack.some((layer) => layer.bgImage && layer.bgImage !== 'none');
    if (hasBgImage) {
      needsReview.push({
        code: 'A11Y_CONTRAST_NEEDS_REVIEW',
        selector: item.selector,
        detail: `BACKGROUND_IMAGE_OR_GRADIENT: Element or ancestor uses background-image/gradient; contrast cannot be computed deterministically.`,
      });
      continue;
    }

    // Walk outermost (html) -> innermost (el)
    let currentBg = { r: 255, g: 255, b: 255, a: 1 };
    const layersFromRoot = [...item.stack].reverse();

    for (const layer of layersFromRoot) {
      const parsedBg = safeParseColor(layer.bgColor);
      if (!parsedBg) continue;
      const layerOpacity = Number.isFinite(layer.opacity) ? Math.max(0, Math.min(1, layer.opacity)) : 1;
      const effAlpha = parsedBg.a * layerOpacity;
      if (effAlpha >= 1) {
        currentBg = { r: parsedBg.r, g: parsedBg.g, b: parsedBg.b, a: 1 };
      } else if (effAlpha > 0) {
        currentBg = compositeOver({ r: parsedBg.r, g: parsedBg.g, b: parsedBg.b, a: effAlpha }, currentBg);
      }
    }

    const parsedFg = safeParseColor(item.fgColor);
    if (!parsedFg) continue;

    const elOpacity = Number.isFinite(item.elOpacity) ? Math.max(0, Math.min(1, item.elOpacity)) : 1;
    const fgWithOpacity = {
      r: parsedFg.r,
      g: parsedFg.g,
      b: parsedFg.b,
      a: parsedFg.a * elOpacity,
    };
    const effectiveFg = fgWithOpacity.a < 1 ? compositeOver(fgWithOpacity, currentBg) : fgWithOpacity;

    const fgLum = relativeLuminance(effectiveFg);
    const bgLum = relativeLuminance(currentBg);
    const ratio = (Math.max(fgLum, bgLum) + 0.05) / (Math.min(fgLum, bgLum) + 0.05);

    const isLargeText = item.fontSize >= 24 || (item.fontSize >= 18.66 && item.fontWeight >= 700);
    const threshold = isLargeText ? 3.0 : 4.5;

    if (ratio < threshold) {
      const fgHex = rgbToHex(effectiveFg);
      const bgHex = rgbToHex(currentBg);
      blocking.push({
        code: 'A11Y_CONTRAST_FAIL',
        selector: item.selector,
        detail: `Contrast ratio ${ratio.toFixed(2)}:1 is below ${threshold}:1 (${fgHex} on effective bg ${bgHex})`,
        wcag: '1.4.3',
      });
    }
  }

  return { blocking, needsReview, checkedCount: elements.length };
}

/**
 * Parses <meta name="viewport"> content string into lowercase key/value pairs.
 */
export function parseViewportMeta(content) {
  const result = Object.create(null);
  if (typeof content !== 'string') return result;
  for (const part of content.split(/[,;]/)) {
    const eqIdx = part.indexOf('=');
    if (eqIdx === -1) continue;
    const key = part.slice(0, eqIdx).trim().toLowerCase();
    const val = part.slice(eqIdx + 1).trim().toLowerCase();
    if (key) result[key] = val;
  }
  return result;
}

/**
 * Collects visible text-bearing leaf elements and their ancestor paint stacks in-browser.
 */
async function collectContrastElements(page) {
  return page.evaluate((maxElements) => {
    function buildSelector(el) {
      if (!el || el.nodeType !== 1) return 'unknown';
      if (el.id) return `#${CSS.escape(el.id)}`;
      const parts = [];
      let cur = el;
      while (cur && cur.nodeType === 1 && cur !== document.body && cur !== document.documentElement) {
        if (cur.id) {
          parts.unshift(`#${CSS.escape(cur.id)}`);
          break;
        }
        const tag = cur.tagName.toLowerCase();
        const siblings = cur.parentElement
          ? Array.from(cur.parentElement.children).filter((c) => c.tagName === cur.tagName)
          : [];
        const idx = siblings.length > 1 ? `:nth-of-type(${siblings.indexOf(cur) + 1})` : '';
        parts.unshift(`${tag}${idx}`);
        cur = cur.parentElement;
      }
      return parts.join(' > ') || el.tagName.toLowerCase();
    }

    function isVisibleElement(el, cs) {
      if (cs.display === 'none' || cs.visibility === 'hidden') return false;
      if (Number.parseFloat(cs.opacity) <= 0) return false;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return false;
      // Skip visually-hidden sr-only text
      if (rect.width <= 1 && rect.height <= 1 && cs.overflow === 'hidden') return false;
      return true;
    }

    const out = [];
    const walker = document.createTreeWalker(document.body || document.documentElement, NodeFilter.SHOW_ELEMENT);
    let node = walker.currentNode;
    while (node && out.length < maxElements) {
      if (node.nodeType === 1 && node.tagName !== 'SCRIPT' && node.tagName !== 'STYLE' && node.tagName !== 'NOSCRIPT') {
        const hasDirectText = Array.from(node.childNodes).some(
          (child) => child.nodeType === Node.TEXT_NODE && child.nodeValue && child.nodeValue.trim().length > 0
        );
        if (hasDirectText) {
          const cs = window.getComputedStyle(node);
          if (isVisibleElement(node, cs)) {
            const stack = [];
            let ancestor = node;
            while (ancestor && ancestor.nodeType === 1) {
              const acs = ancestor === node ? cs : window.getComputedStyle(ancestor);
              stack.push({
                bgColor: acs.backgroundColor,
                bgImage: acs.backgroundImage,
                opacity: Number.parseFloat(acs.opacity),
              });
              ancestor = ancestor.parentElement;
            }
            const weightRaw = cs.fontWeight;
            const fontWeight = Number.isFinite(Number(weightRaw))
              ? Number(weightRaw)
              : weightRaw === 'bold'
                ? 700
                : 400;

            out.push({
              selector: buildSelector(node),
              fgColor: cs.color,
              elOpacity: Number.parseFloat(cs.opacity),
              fontSize: Number.parseFloat(cs.fontSize) || 16,
              fontWeight,
              stack,
            });
          }
        }
      }
      node = walker.nextNode();
    }
    return out;
  }, MAX_CONTRAST_ELEMENTS);
}

/**
 * Runs labels, aria-labelledby ID-ref, and document-level checks (D3-D5 fixes).
 */
async function runLabelsAndDocumentChecks(page) {
  const raw = await page.evaluate(() => {
    function buildSelector(el) {
      if (!el || el.nodeType !== 1) return 'unknown';
      if (el.id) return `#${CSS.escape(el.id)}`;
      const tag = el.tagName.toLowerCase();
      const name = el.getAttribute('name');
      if (name) return `${tag}[name="${CSS.escape(name)}"]`;
      return tag;
    }

    function isVisible(el) {
      const cs = window.getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden' || Number.parseFloat(cs.opacity) <= 0) {
        return false;
      }
      const rect = el.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    }

    const orphanedControls = [];
    const controls = document.querySelectorAll(
      'input:not([type="hidden"]):not([type="submit"]):not([type="reset"]):not([type="button"]):not([type="image"]), select, textarea'
    );
    for (const el of controls) {
      if (!isVisible(el)) continue;

      const hasLabel =
        el.labels &&
        Array.from(el.labels).some((lbl) => (lbl.textContent || '').trim().length > 0);
      const ariaLabel = (el.getAttribute('aria-label') || '').trim();
      const labelledByRaw = (el.getAttribute('aria-labelledby') || '').trim();

      let hasValidLabelledBy = false;
      if (labelledByRaw.length > 0) {
        const ids = labelledByRaw.split(/\s+/);
        hasValidLabelledBy =
          ids.length > 0 &&
          ids.every((id) => {
            const target = document.getElementById(id);
            return target !== null && (target.textContent || '').trim().length > 0;
          });
      }

      if (!hasLabel && ariaLabel.length === 0 && !hasValidLabelledBy) {
        orphanedControls.push({
          selector: buildSelector(el),
          hasBrokenLabelledBy: labelledByRaw.length > 0 && !hasValidLabelledBy,
        });
      }
    }

    const docLang = (document.documentElement?.lang || '').trim();
    const docTitle = (document.title || '').trim();
    const viewportMeta = document.querySelector('meta[name="viewport"]')?.getAttribute('content') ?? null;

    // Check CSS animations/transitions or canvas vs @media (prefers-reduced-motion)
    let hasMotionOrCanvas = document.querySelector('canvas') !== null;
    if (!hasMotionOrCanvas) {
      const allEls = document.querySelectorAll('*');
      for (let i = 0; i < Math.min(allEls.length, 300); i += 1) {
        const cs = window.getComputedStyle(allEls[i]);
        const hasAnim = cs.animationName && cs.animationName !== 'none' && Number.parseFloat(cs.animationDuration) > 0;
        const hasTrans = cs.transitionProperty && cs.transitionProperty !== 'none' && Number.parseFloat(cs.transitionDuration) > 0;
        if (hasAnim || hasTrans) {
          hasMotionOrCanvas = true;
          break;
        }
      }
    }

    function hasReducedMotionInRules(cssRules) {
      if (!cssRules) return false;
      for (const rule of Array.from(cssRules)) {
        if (
          rule.type === CSSRule.MEDIA_RULE &&
          typeof rule.conditionText === 'string' &&
          rule.conditionText.includes('prefers-reduced-motion')
        ) {
          return true;
        }
        if ('cssRules' in rule && rule.cssRules && hasReducedMotionInRules(rule.cssRules)) {
          return true;
        }
      }
      return false;
    }

    let hasReducedMotionRule = false;
    if (hasMotionOrCanvas) {
      for (const sheet of Array.from(document.styleSheets)) {
        try {
          if (hasReducedMotionInRules(sheet.cssRules)) {
            hasReducedMotionRule = true;
            break;
          }
        } catch {
          // Cross-origin stylesheet cannot be inspected
        }
      }
    }

    return {
      orphanedControls,
      docLangMissing: docLang.length === 0,
      docTitleMissing: docTitle.length === 0,
      viewportMeta,
      hasMotionOrCanvas,
      hasReducedMotionRule,
    };
  });

  const blocking = [];
  const warnings = [];

  for (const ctrl of raw.orphanedControls) {
    blocking.push({
      code: 'A11Y_ORPHANED_CONTROL',
      selector: ctrl.selector,
      detail: ctrl.hasBrokenLabelledBy
        ? 'Form control has aria-labelledby referencing missing or empty element(s).'
        : 'Form control is missing an associated <label>, aria-label, or valid aria-labelledby.',
      wcag: '1.3.1',
    });
  }

  if (raw.docLangMissing) {
    blocking.push({
      code: 'A11Y_DOC_LANG_MISSING',
      selector: 'html',
      detail: 'Document <html> element is missing a non-empty lang attribute.',
      wcag: '3.1.1',
    });
  }

  if (raw.docTitleMissing) {
    blocking.push({
      code: 'A11Y_DOC_TITLE_MISSING',
      selector: 'head > title',
      detail: 'Document <title> is missing or empty.',
      wcag: '2.4.2',
    });
  }

  if (raw.viewportMeta !== null) {
    const vpMap = parseViewportMeta(raw.viewportMeta);
    const userScalable = vpMap['user-scalable'];
    const maxScale = vpMap['maximum-scale'] !== undefined ? Number.parseFloat(vpMap['maximum-scale']) : null;
    if (
      userScalable === 'no' ||
      userScalable === '0' ||
      (maxScale !== null && Number.isFinite(maxScale) && maxScale < 2)
    ) {
      blocking.push({
        code: 'A11Y_VIEWPORT_ZOOM_BLOCKED',
        selector: 'meta[name="viewport"]',
        detail: `Viewport meta blocks pinch-to-zoom ("${raw.viewportMeta}").`,
        wcag: '1.4.4',
      });
    }
  }

  if (raw.hasMotionOrCanvas && !raw.hasReducedMotionRule) {
    warnings.push({
      code: 'A11Y_REDUCED_MOTION_NOTE',
      detail: 'CSS animations/transitions or <canvas> detected without a @media (prefers-reduced-motion) rule.',
    });
  }

  return { blocking, warnings };
}

/**
 * Runs WCAG 2.2 SC 2.5.8 target size check (>= 24x24px) in strict + 2.2 mode.
 */
async function runTargetSizeCheck(page) {
  const failures = await page.evaluate(() => {
    function buildSelector(el) {
      if (!el || el.nodeType !== 1) return 'unknown';
      if (el.id) return `#${CSS.escape(el.id)}`;
      const tag = el.tagName.toLowerCase();
      const ariaLabel = el.getAttribute('aria-label');
      if (ariaLabel) return `${tag}[aria-label="${CSS.escape(ariaLabel)}"]`;
      return tag;
    }

    function isVisible(el) {
      const cs = window.getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden' || Number.parseFloat(cs.opacity) <= 0) {
        return false;
      }
      const rect = el.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    }

    const candidates = Array.from(
      document.querySelectorAll('button, input:not([type="hidden"]), select, textarea, [role="button"], a[href]')
    ).filter(isVisible);

    const boxes = candidates.map((el) => {
      const cs = window.getComputedStyle(el);
      let rect = el.getBoundingClientRect();

      // Include associated <label> hit area for checkboxes and radios
      if (el.tagName === 'INPUT' && (el.type === 'checkbox' || el.type === 'radio') && el.labels) {
        for (const lbl of Array.from(el.labels)) {
          if (isVisible(lbl)) {
            const lr = lbl.getBoundingClientRect();
            const left = Math.min(rect.left, lr.left);
            const top = Math.min(rect.top, lr.top);
            const right = Math.max(rect.right, lr.right);
            const bottom = Math.max(rect.bottom, lr.bottom);
            rect = {
              left,
              top,
              right,
              bottom,
              width: right - left,
              height: bottom - top,
            };
          }
        }
      }

      const isInlineProseLink =
        el.tagName === 'A' &&
        cs.display === 'inline' &&
        el.closest('p, li, dd, blockquote, td, th, figcaption') !== null;

      return {
        el,
        selector: buildSelector(el),
        left: rect.left,
        top: rect.top,
        right: rect.right,
        bottom: rect.bottom,
        width: rect.width,
        height: rect.height,
        cx: rect.left + rect.width / 2,
        cy: rect.top + rect.height / 2,
        isInlineProseLink,
      };
    });

    const out = [];
    for (let i = 0; i < boxes.length; i += 1) {
      const b = boxes[i];
      if (b.isInlineProseLink) continue;
      if (b.width >= 24 && b.height >= 24) continue;

      // Spacing exception: 24px-diameter circle centered on undersized target
      // must not intersect any other target's box or undersized 24px circle.
      let intersects = false;
      for (let j = 0; j < boxes.length; j += 1) {
        if (i === j) continue;
        const o = boxes[j];
        const nearX = Math.max(o.left, Math.min(b.cx, o.right));
        const nearY = Math.max(o.top, Math.min(b.cy, o.bottom));
        const dx = b.cx - nearX;
        const dy = b.cy - nearY;
        if (dx * dx + dy * dy < 144) {
          intersects = true;
          break;
        }
        if (o.width < 24 || o.height < 24) {
          const cdx = b.cx - o.cx;
          const cdy = b.cy - o.cy;
          if (cdx * cdx + cdy * cdy < 576) {
            intersects = true;
            break;
          }
        }
      }

      if (intersects) {
        out.push({
          selector: b.selector,
          width: Math.round(b.width),
          height: Math.round(b.height),
        });
      }
    }
    return out;
  });

  return failures.map((f) => ({
    code: 'A11Y_TARGET_SIZE_FAIL',
    selector: f.selector,
    detail: `Interactive target size ${f.width}x${f.height}px is below 24x24px minimum without 24px spacing clearance.`,
    wcag: '2.5.8',
  }));
}

/**
 * Runs keyboard Tab walker (focus visibility, traps, and WCAG 2.2 obscured focus) in strict mode.
 */
async function runKeyboardTabWalker(page, wcagLevel) {
  const blocking = [];
  let tabStopsChecked = 0;

  // Snapshot unfocused styles for all focusable candidates before Tabbing
  const totalFocusables = await page.evaluate(() => {
    if (document.activeElement && document.activeElement !== document.body) {
      document.activeElement.blur();
    }
    const candidates = document.querySelectorAll(
      'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])'
    );
    window.__cfUnfocusedStyles = new WeakMap();
    window.__cfVisitedIds = new WeakMap();
    window.__cfNextElId = 1;
    window.__cfPrevEl = null;
    let visibleCount = 0;
    for (const el of candidates) {
      const cs = window.getComputedStyle(el);
      if (cs.display !== 'none' && cs.visibility !== 'hidden') {
        visibleCount += 1;
      }
      window.__cfUnfocusedStyles.set(el, {
        outlineStyle: cs.outlineStyle,
        outlineWidth: cs.outlineWidth,
        outlineColor: cs.outlineColor,
        boxShadow: cs.boxShadow,
        borderColor: cs.borderColor,
        backgroundColor: cs.backgroundColor,
      });
    }
    return visibleCount;
  });

  const MAX_NATIVE_MEDIA_TAB_STOPS = 10;
  const visited = [];
  const reportedNoFocus = new Set();
  const reportedObscured = new Set();
  let previousSelector = null;
  let firstSelector = null;
  let sameElementStreak = 0;

  for (let step = 0; step < MAX_TAB_STEPS; step += 1) {
    await page.keyboard.press('Tab');

    const info = await page.evaluate((checkObscured) => {
      const el = document.activeElement;
      if (!el || el === document.body || el === document.documentElement) {
        return { isBody: true };
      }

      function buildSelector(node) {
        if (node.id) return `#${CSS.escape(node.id)}`;
        const testId = node.getAttribute('data-testid');
        const tag = node.tagName.toLowerCase();
        if (testId) return `${tag}[data-testid="${CSS.escape(testId)}"]`;
        const name = node.getAttribute('name');
        if (name) return `${tag}[name="${CSS.escape(name)}"]`;
        const parent = node.parentElement;
        if (parent) {
          const siblings = Array.from(parent.children).filter((c) => c.tagName === node.tagName);
          if (siblings.length > 1) {
            return `${tag}:nth-of-type(${siblings.indexOf(node) + 1})`;
          }
        }
        return tag;
      }

      const tag = el.tagName.toLowerCase();
      const isNativeMediaControls = (tag === 'video' || tag === 'audio') && el.hasAttribute('controls');
      const selector = buildSelector(el);
      let elId = window.__cfVisitedIds.get(el);
      if (!elId) {
        elId = window.__cfNextElId++;
        window.__cfVisitedIds.set(el, elId);
      }
      const isSameElement = window.__cfPrevEl === el;
      window.__cfPrevEl = el;
      const cs = window.getComputedStyle(el);
      const unfocused = window.__cfUnfocusedStyles?.get(el) ?? null;

      const outlineW = Number.parseFloat(cs.outlineWidth) || 0;
      const hasOutline = cs.outlineStyle !== 'none' && outlineW > 0;
      const outlineChanged =
        !unfocused ||
        cs.outlineStyle !== unfocused.outlineStyle ||
        cs.outlineWidth !== unfocused.outlineWidth ||
        cs.outlineColor !== unfocused.outlineColor;
      const shadowChanged = unfocused ? cs.boxShadow !== unfocused.boxShadow && cs.boxShadow !== 'none' : false;
      const borderChanged = unfocused ? cs.borderColor !== unfocused.borderColor : false;
      const bgChanged = unfocused ? cs.backgroundColor !== unfocused.backgroundColor : false;

      // Native <video controls>/<audio controls> render focus rings on closed UA shadow buttons
      const focusVisible =
        isNativeMediaControls || (hasOutline && outlineChanged) || shadowChanged || borderChanged || bgChanged;

      let obscured = false;
      if (checkObscured) {
        el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        const rect = el.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
          const insetX = Math.min(4, rect.width / 4);
          const insetY = Math.min(4, rect.height / 4);
          const points = [
            [rect.left + rect.width / 2, rect.top + rect.height / 2],
            [rect.left + insetX, rect.top + insetY],
            [rect.right - insetX, rect.top + insetY],
            [rect.left + insetX, rect.bottom - insetY],
            [rect.right - insetX, rect.bottom - insetY],
          ].filter(([x, y]) => x >= 0 && x < window.innerWidth && y >= 0 && y < window.innerHeight);

          if (points.length > 0) {
            obscured = points.every(([x, y]) => {
              const hit = document.elementFromPoint(x, y);
              return !hit || (hit !== el && !el.contains(hit));
            });
          }
        }
      }

      const inModal = el.closest('[role="dialog"][aria-modal="true"]') !== null;

      return {
        isBody: false,
        elId,
        isSameElement,
        isNativeMediaControls,
        selector,
        focusVisible,
        obscured,
        inModal,
      };
    }, wcagLevel === '2.2');

    if (info.isBody) {
      break;
    }

    tabStopsChecked += 1;

    if (step === 0) {
      firstSelector = info.elId;
    } else if (info.elId === firstSelector && visited.length >= 2 && !info.isSameElement) {
      break;
    }

    if (!info.focusVisible && !reportedNoFocus.has(info.elId)) {
      reportedNoFocus.add(info.elId);
      blocking.push({
        code: 'A11Y_FOCUS_NOT_VISIBLE',
        selector: info.selector,
        detail: 'Focused element has no visible focus indicator delta (:focus-visible outline/box-shadow/border).',
        wcag: '2.4.7',
      });
    }

    if (info.obscured && !reportedObscured.has(info.elId)) {
      reportedObscured.add(info.elId);
      blocking.push({
        code: 'A11Y_FOCUS_OBSCURED',
        selector: info.selector,
        detail: 'Focused element is completely obscured by an overlapping element at all sampled points.',
        wcag: '2.4.11',
      });
    }

    if (previousSelector && info.isSameElement) {
      sameElementStreak += 1;
      const allowedStreak = info.isNativeMediaControls ? MAX_NATIVE_MEDIA_TAB_STOPS : 0;
      if (sameElementStreak > allowedStreak && !info.inModal) {
        blocking.push({
          code: 'A11Y_FOCUS_TRAP',
          selector: info.selector,
          detail: 'Keyboard Tab focus remained trapped on a non-modal element.',
          wcag: '2.1.2',
        });
        break;
      }
      if (info.isNativeMediaControls) {
        // Internal UA shadow-DOM Tab stop inside <video controls>/<audio controls>
        previousSelector = info.elId;
        continue;
      }
    } else {
      sameElementStreak = 0;
    }

    visited.push(info.elId);
    if (visited.length >= 5 && new Set(visited).size <= 2 && totalFocusables > 2 && !info.inModal) {
      blocking.push({
        code: 'A11Y_FOCUS_TRAP',
        selector: info.selector,
        detail: 'Keyboard Tab focus cycles within <= 2 non-modal elements without reaching remaining focusables.',
        wcag: '2.1.2',
      });
      break;
    }

    previousSelector = info.elId;
  }

  // Clean up helper WeakMap
  await page.evaluate(() => {
    delete window.__cfUnfocusedStyles;
    delete window.__cfVisitedIds;
    delete window.__cfNextElId;
    delete window.__cfPrevEl;
  });

  return { blocking, tabStopsChecked };
}

/**
 * Runs deterministic modal trigger trap & focus restoration checks.
 */
async function runModalTriggerChecks(page, modalTriggers) {
  const blocking = [];
  let modalsChecked = 0;

  for (const spec of modalTriggers) {
    modalsChecked += 1;
    const closeKey = spec.closeKey ?? 'Escape';

    try {
      await page.locator(spec.triggerSelector).first().click({ timeout: 5000 });
    } catch (err) {
      blocking.push({
        code: 'A11Y_MODAL_TRAP_FAIL',
        selector: spec.triggerSelector,
        detail: `Failed to click modal trigger: ${err.message}`,
        wcag: '2.1.2',
      });
      continue;
    }

    const modalVisible = await page
      .locator(spec.modalSelector)
      .first()
      .isVisible()
      .catch(() => false);

    if (!modalVisible) {
      blocking.push({
        code: 'A11Y_MODAL_TRAP_FAIL',
        selector: spec.modalSelector,
        detail: `Modal "${spec.modalSelector}" did not become visible after clicking "${spec.triggerSelector}".`,
        wcag: '2.1.2',
      });
      continue;
    }

    for (let step = 0; step < MAX_MODAL_TAB_STEPS; step += 1) {
      await page.keyboard.press('Tab');
      const inside = await page.evaluate((modalSel) => {
        const modal = document.querySelector(modalSel);
        const active = document.activeElement;
        return Boolean(modal && active && modal.contains(active));
      }, spec.modalSelector);

      if (!inside) {
        blocking.push({
          code: 'A11Y_MODAL_TRAP_FAIL',
          selector: spec.modalSelector,
          detail: `Keyboard Tab focus escaped modal "${spec.modalSelector}" at step ${step + 1}.`,
          wcag: '2.1.2',
        });
        break;
      }
    }

    await page.keyboard.press(closeKey);

    const restored = await page.evaluate((trigSel) => {
      const active = document.activeElement;
      if (!active || active === document.body || active === document.documentElement) {
        return false;
      }
      const trigger = document.querySelector(trigSel);
      if (trigger && (active === trigger || trigger.contains(active))) {
        return true;
      }
      const cs = window.getComputedStyle(active);
      return cs.display !== 'none' && cs.visibility !== 'hidden';
    }, spec.triggerSelector);

    if (!restored) {
      blocking.push({
        code: 'A11Y_MODAL_RESTORE_FAIL',
        selector: spec.triggerSelector,
        detail: `Focus was lost to document.body after closing modal "${spec.modalSelector}" with "${closeKey}".`,
        wcag: '2.4.3',
      });
    }
  }

  return { blocking, modalsChecked };
}

/**
 * Runs @axe-core/playwright analysis and maps violations/incomplete findings.
 */
async function runAxeAnalysis(page, AxeBuilder, wcagLevel) {
  const tags = WCAG_TAGS[wcagLevel] ?? WCAG_TAGS['2.2'];
  const axeResults = await new AxeBuilder({ page }).withTags(tags).analyze();

  const blocking = [];
  const warnings = [];
  const needsReview = [];

  for (const violation of axeResults.violations ?? []) {
    const nodes = violation.nodes && violation.nodes.length > 0 ? violation.nodes : [{}];
    const isBlocking = violation.impact === 'critical' || violation.impact === 'serious';
    for (const node of nodes) {
      const selector = Array.isArray(node.target) ? node.target.join(' ') : undefined;
      const detail = `[${violation.id}] ${violation.help} (${violation.impact ?? 'unknown'})`;
      if (isBlocking) {
        blocking.push({
          code: 'A11Y_AXE_VIOLATION',
          ...(selector ? { selector } : {}),
          detail,
          wcag: violation.id,
        });
      } else {
        warnings.push({
          code: 'A11Y_AXE_WARNING',
          ...(selector ? { selector } : {}),
          detail,
        });
      }
    }
  }

  for (const inc of axeResults.incomplete ?? []) {
    const nodes = inc.nodes && inc.nodes.length > 0 ? inc.nodes : [{}];
    for (const node of nodes) {
      const selector = Array.isArray(node.target) ? node.target.join(' ') : undefined;
      needsReview.push({
        code: 'A11Y_AXE_INCOMPLETE',
        ...(selector ? { selector } : {}),
        detail: `[${inc.id}] ${inc.help}`,
      });
    }
  }

  return { blocking, warnings, needsReview };
}

/**
 * Runs the full runtime accessibility suite for a single target page.
 */
export async function runA11yChecksOnPage({ page, target, wcagLevel = '2.2', AxeBuilder = null }) {
  const mode = target.a11y ?? (target.checkOverflow === false ? 'skip' : 'strict');

  if (mode === 'skip') {
    return {
      mode: 'skip',
      wcagLevel,
      axeStatus: 'skipped',
      blocking: [],
      warnings: [],
      needsReview: [],
      stats: {
        tabStopsChecked: 0,
        modalsChecked: 0,
        contrastElementsChecked: 0,
      },
    };
  }

  const blocking = [];
  const warnings = [];
  const needsReview = [];
  const stats = {
    tabStopsChecked: 0,
    modalsChecked: 0,
    contrastElementsChecked: 0,
  };

  // 1. Ancestor-walking composite contrast
  const contrastElements = await collectContrastElements(page);
  const contrastRes = evaluateCompositeContrast(contrastElements);
  blocking.push(...contrastRes.blocking);
  needsReview.push(...contrastRes.needsReview);
  stats.contrastElementsChecked = contrastRes.checkedCount;

  // 2. Labels, aria-labelledby & document checks
  const docRes = await runLabelsAndDocumentChecks(page);
  blocking.push(...docRes.blocking);
  warnings.push(...docRes.warnings);

  // 3. Strict-mode checks (Keyboard Tab walker, Modal triggers, WCAG 2.2 Target Size)
  if (mode === 'strict') {
    const tabRes = await runKeyboardTabWalker(page, wcagLevel);
    blocking.push(...tabRes.blocking);
    stats.tabStopsChecked = tabRes.tabStopsChecked;

    if (Array.isArray(target.a11yModalTriggers) && target.a11yModalTriggers.length > 0) {
      const modalRes = await runModalTriggerChecks(page, target.a11yModalTriggers);
      blocking.push(...modalRes.blocking);
      stats.modalsChecked = modalRes.modalsChecked;
    }

    if (wcagLevel === '2.2') {
      const targetSizeFailures = await runTargetSizeCheck(page);
      blocking.push(...targetSizeFailures);
    }
  }

  // 4. @axe-core/playwright integration
  let axeStatus = 'unavailable';
  if (AxeBuilder) {
    const axeRes = await runAxeAnalysis(page, AxeBuilder, wcagLevel);
    blocking.push(...axeRes.blocking);
    warnings.push(...axeRes.warnings);
    needsReview.push(...axeRes.needsReview);
    axeStatus = 'ran';
  }

  return {
    mode,
    wcagLevel,
    axeStatus,
    blocking,
    warnings,
    needsReview,
    stats,
  };
}
