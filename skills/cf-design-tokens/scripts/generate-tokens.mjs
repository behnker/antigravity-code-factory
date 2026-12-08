#!/usr/bin/env node
/**
 * Hardened W3C Design Token Compiler (Zero Dependencies)
 *
 * Compiles 3-layer tokens.json (primitive -> semantic -> component + dark.semantic)
 * into CSS custom properties + optional Tailwind CSS v4 @theme inline mappings,
 * with prototype-pollution guards, cycle detection, strict reference validation,
 * CSS-injection sanitization, and automated WCAG 2.1 AA contrast checks (>= 4.5:1).
 *
 * W3C token JSON structure inspired by nextlevelbuilder/ui-ux-pro-max-skill (MIT).
 *
 * Usage:
 *   node generate-tokens.mjs --config design/tokens.json --out src/styles/tokens.css --format tailwind-v4 [--strict]
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SAFE_KEY_RE = /^[a-zA-Z0-9_-]+$/;
const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const UNSAFE_CSS_VALUE_RE =
  /[;{}\r\n\0]|\/\*|\*\/|<\/style|javascript:|vbscript:|expression\s*\(|url\s*\(\s*["']?\s*(?:javascript|data|vbscript):/i;
const HEX_COLOR_RE = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

const FILL_CONTRAST_PAIRS = [
  ["foreground", "background"],
  ["muted-foreground", "background"],
  ["primary-foreground", "primary"],
  ["secondary-foreground", "secondary"],
  ["accent-foreground", "accent"],
  ["highlight-foreground", "highlight"],
  ["destructive-foreground", "destructive"],
];

const SURFACE_CONTRAST_KEYS = ["background", "surface", "surface-elevated", "card"];

function isPlainObject(val) {
  return val !== null && typeof val === "object" && !Array.isArray(val);
}

function readRequiredFlagValue(argv, index, flag) {
  const val = argv[index];
  if (val === undefined || val === "" || val.startsWith("-")) {
    throw new Error(`Missing value for ${flag}.`);
  }
  return val;
}

export function parseArgs(argv) {
  const opts = {
    config: null,
    out: null,
    format: "tailwind-v4",
    skipContrast: false,
    minContrast: 4.5,
    strict: false,
    json: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--config" || arg === "-c") {
      opts.config = readRequiredFlagValue(argv, ++i, arg);
    } else if (arg === "--out" || arg === "-o") {
      opts.out = readRequiredFlagValue(argv, ++i, arg);
    } else if (arg === "--format" || arg === "-f") {
      opts.format = readRequiredFlagValue(argv, ++i, arg);
    } else if (arg === "--skip-contrast") {
      opts.skipContrast = true;
    } else if (arg === "--strict") {
      opts.strict = true;
    } else if (arg === "--json") {
      opts.json = true;
    } else if (arg === "--min-contrast") {
      opts.minContrast = Number(readRequiredFlagValue(argv, ++i, arg));
    } else if (arg === "--help" || arg === "-h") {
      opts.help = true;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  if (!["css", "tailwind-v4"].includes(opts.format)) {
    throw new Error(`Invalid --format "${opts.format}". Expected "css" or "tailwind-v4".`);
  }
  if (!Number.isFinite(opts.minContrast) || opts.minContrast < 1 || opts.minContrast > 21) {
    throw new Error(`Invalid --min-contrast "${opts.minContrast}". Must be between 1 and 21.`);
  }
  return opts;
}

export function hexToRgb(hex) {
  if (typeof hex !== "string" || !HEX_COLOR_RE.test(hex.trim())) {
    return null;
  }
  let raw = hex.trim().slice(1);
  if (raw.length === 3) {
    raw = raw
      .split("")
      .map((ch) => ch + ch)
      .join("");
  }
  const num = Number.parseInt(raw, 16);
  return {
    r: (num >> 16) & 255,
    g: (num >> 8) & 255,
    b: num & 255,
  };
}

export function relativeLuminance({ r, g, b }) {
  const channel = (c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

export function contrastRatio(hexA, hexB) {
  const rgbA = hexToRgb(hexA);
  const rgbB = hexToRgb(hexB);
  if (!rgbA || !rgbB) return null;
  const lumA = relativeLuminance(rgbA);
  const lumB = relativeLuminance(rgbB);
  const lighter = Math.max(lumA, lumB);
  const darker = Math.min(lumA, lumB);
  return (lighter + 0.05) / (darker + 0.05);
}

function getByPath(root, dotPath) {
  const segments = dotPath.split(".");
  let current = root;
  for (const seg of segments) {
    if (FORBIDDEN_KEYS.has(seg)) {
      throw new Error(`Forbidden prototype key "${seg}" in token reference "{${dotPath}}".`);
    }
    if (!isPlainObject(current) || !Object.hasOwn(current, seg)) {
      return undefined;
    }
    current = current[seg];
  }
  return current;
}

export function resolveTokenValue(rawValue, rootTokens, visited = new Set()) {
  if (typeof rawValue !== "string") {
    throw new Error(`Token $value must be a string, received ${typeof rawValue}.`);
  }
  if (/[\r\n\0]/.test(rawValue)) {
    throw new Error("Unsafe CSS value rejected: control characters are not allowed.");
  }
  const trimmed = rawValue.trim();
  const refMatch = /^\{([a-zA-Z0-9_.-]+)\}$/.exec(trimmed);
  if (!refMatch) {
    if (UNSAFE_CSS_VALUE_RE.test(trimmed)) {
      throw new Error(`Unsafe CSS value rejected: "${trimmed}"`);
    }
    return trimmed;
  }

  const refPath = refMatch[1];
  if (visited.has(refPath)) {
    throw new Error(`Cyclic token reference detected: ${[...visited, refPath].join(" -> ")}`);
  }

  const target = getByPath(rootTokens, refPath);
  if (target === undefined) {
    throw new Error(`Unresolved token reference: "{${refPath}}"`);
  }

  const nextValue =
    isPlainObject(target) && Object.hasOwn(target, "$value") ? target.$value : target;
  if (typeof nextValue !== "string") {
    throw new Error(`Token reference "{${refPath}}" does not resolve to a leaf $value.`);
  }

  const nextVisited = new Set(visited);
  nextVisited.add(refPath);
  return resolveTokenValue(nextValue, rootTokens, nextVisited);
}

function flattenLayer(obj, rootTokens, prefix = [], out = Object.create(null)) {
  if (!isPlainObject(obj)) return out;
  for (const key of Object.keys(obj)) {
    if (key.startsWith("$")) continue;
    if (FORBIDDEN_KEYS.has(key)) {
      throw new Error(`Forbidden prototype key "${key}" in token config.`);
    }
    if (!SAFE_KEY_RE.test(key)) {
      throw new Error(`Invalid token key "${key}". Allowed characters: a-z, A-Z, 0-9, _, -.`);
    }
    const node = obj[key];
    const nextPath = [...prefix, key];
    if (isPlainObject(node) && Object.hasOwn(node, "$value")) {
      const cssName = `--${nextPath.join("-")}`;
      out[cssName] = resolveTokenValue(node.$value, rootTokens);
    } else if (isPlainObject(node)) {
      flattenLayer(node, rootTokens, nextPath, out);
    }
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Composite (translucent-surface) contrast — spec §3.4 (v3.3.0)       */
/* ------------------------------------------------------------------ */

const NUM_RE = "([+-]?(?:\\d+\\.?\\d*|\\.\\d+))";
const RGB_COMMA_RE = new RegExp(
  `^rgba?\\(\\s*${NUM_RE}\\s*,\\s*${NUM_RE}\\s*,\\s*${NUM_RE}\\s*(?:,\\s*${NUM_RE}(%?)\\s*)?\\)$`,
  "i"
);
const RGB_SPACE_RE = new RegExp(
  `^rgba?\\(\\s*${NUM_RE}\\s+${NUM_RE}\\s+${NUM_RE}\\s*(?:\\/\\s*${NUM_RE}(%?)\\s*)?\\)$`,
  "i"
);
const LARGE_TEXT_PX = 24;
const LARGE_BOLD_TEXT_PX = 18.66;
const COMPOSITE_NORMAL_THRESHOLD = 4.5;
const COMPOSITE_LARGE_THRESHOLD = 3.0;
const BACKDROP_KINDS = new Set(["gradient", "solid", "sampled-image"]);
const OPAQUE_HEX_RE = /^#[0-9A-Fa-f]{6}$/;

/**
 * Parses `#RGB`, `#RRGGBB`, `#RRGGBBAA`, `rgb()` or `rgba()` into float channels {r,g,b,a}
 * (r/g/b 0-255, a 0-1). Everything else throws.
 */
export function parseColor(str) {
  if (typeof str !== "string") throw new Error(`Unparseable color: ${String(str)}`);
  const s = str.trim();
  const hex = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.exec(s);
  if (hex) {
    let raw = hex[1];
    if (raw.length === 3) raw = raw.split("").map((ch) => ch + ch).join("");
    const r = Number.parseInt(raw.slice(0, 2), 16);
    const g = Number.parseInt(raw.slice(2, 4), 16);
    const b = Number.parseInt(raw.slice(4, 6), 16);
    const a = raw.length === 8 ? Number.parseInt(raw.slice(6, 8), 16) / 255 : 1;
    return { r, g, b, a };
  }
  const m = RGB_COMMA_RE.exec(s) ?? RGB_SPACE_RE.exec(s);
  if (m) {
    const [r, g, b] = [Number(m[1]), Number(m[2]), Number(m[3])];
    let a = m[4] === undefined ? 1 : Number(m[4]);
    if (m[5] === "%") a /= 100;
    for (const c of [r, g, b]) {
      if (!Number.isFinite(c) || c < 0 || c > 255) throw new Error(`Color channel out of range: ${str}`);
    }
    if (!Number.isFinite(a) || a < 0 || a > 1) throw new Error(`Alpha out of range: ${str}`);
    return { r, g, b, a };
  }
  throw new Error(`Unparseable color: ${str}`);
}

/** Source-over composite of `fg` (with alpha) onto an opaque background. Float, no rounding. */
export function compositeOver(fg, bgOpaque) {
  const a = fg.a ?? 1;
  return {
    r: fg.r * a + bgOpaque.r * (1 - a),
    g: fg.g * a + bgOpaque.g * (1 - a),
    b: fg.b * a + bgOpaque.b * (1 - a),
    a: 1,
  };
}

/** Each stop plus `perSegment` linear sRGB steps per segment (t = k/perSegment, stops inclusive). */
export function sampleBackdrop(stops, perSegment = 16) {
  if (!Array.isArray(stops) || stops.length === 0) throw new Error("Backdrop requires at least one stop.");
  if (!Number.isInteger(perSegment) || perSegment < 1) throw new Error("perSegment must be a positive integer.");
  const parsed = stops.map((s) => (typeof s === "string" ? parseColor(s) : s));
  if (parsed.length === 1) return [{ r: parsed[0].r, g: parsed[0].g, b: parsed[0].b, a: 1 }];
  const out = [];
  for (let i = 0; i < parsed.length - 1; i += 1) {
    const A = parsed[i];
    const B = parsed[i + 1];
    for (let k = 0; k < perSegment; k += 1) {
      const t = k / perSegment;
      out.push({ r: A.r + (B.r - A.r) * t, g: A.g + (B.g - A.g) * t, b: A.b + (B.b - A.b) * t, a: 1 });
    }
  }
  const last = parsed[parsed.length - 1];
  out.push({ r: last.r, g: last.g, b: last.b, a: 1 });
  return out;
}

function ratioOf(c1, c2) {
  const l1 = relativeLuminance(c1);
  const l2 = relativeLuminance(c2);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function toHex({ r, g, b }) {
  const h = (c) => Math.round(Math.min(255, Math.max(0, c))).toString(16).padStart(2, "0");
  return `#${h(r)}${h(g)}${h(b)}`;
}

function parseFontSizePx(value) {
  if (typeof value === "number") return value;
  if (typeof value !== "string") return null;
  const m = /^\s*(\d+(?:\.\d+)?|\.\d+)\s*(px|rem)?\s*$/.exec(value);
  if (!m) return null;
  return m[2] === "rem" ? Number(m[1]) * 16 : Number(m[1]);
}

function isLargeText(typo) {
  if (!typo) return false;
  const px = parseFontSizePx(typo.fontSizePx ?? typo.fontSize);
  const weight = Number(typo.fontWeight ?? 400);
  if (px === null || !Number.isFinite(px)) return false;
  return px >= LARGE_TEXT_PX || (px >= LARGE_BOLD_TEXT_PX && weight >= 700);
}

function tryParseColor(value) {
  try {
    return parseColor(value);
  } catch {
    return null;
  }
}

/** Validates a `backdrop` object ({kind, stops}); returns the normalized form or throws BACKDROP_INVALID. */
export function validateBackdrop(backdrop) {
  if (!isPlainObject(backdrop)) throw new Error("BACKDROP_INVALID: backdrop must be an object {kind, stops}.");
  const { kind, stops } = backdrop;
  if (!BACKDROP_KINDS.has(kind)) throw new Error(`BACKDROP_INVALID: kind must be gradient|solid|sampled-image.`);
  if (!Array.isArray(stops) || stops.length < 1 || stops.length > 12) {
    throw new Error("BACKDROP_INVALID: stops must contain 1-12 entries.");
  }
  for (const s of stops) {
    if (typeof s !== "string" || !OPAQUE_HEX_RE.test(s)) {
      throw new Error(`BACKDROP_INVALID: stop "${String(s)}" must be an opaque #RRGGBB color.`);
    }
  }
  if (kind === "solid" && stops.length !== 1) throw new Error("BACKDROP_INVALID: kind solid requires exactly 1 stop.");
  if (kind === "sampled-image" && stops.length < 2) {
    throw new Error("BACKDROP_INVALID: kind sampled-image requires at least 2 stops.");
  }
  return { kind, stops: [...stops] };
}

/**
 * Checks worst-case contrast of text over translucent fills blended over every backdrop sample.
 * componentMap: { [name]: { backgroundColor?, textColor?, onSurface?, typography?: string|{fontSizePx|fontSize, fontWeight} } }
 * backdrop: { kind, stops } | null. typographyMap: { [name]: {fontSizePx|fontSize, fontWeight} }.
 * Returns { results, failures, missingBackdrop: string[], errors: string[] }.
 */
export function checkCompositeContrast(componentMap, backdrop, typographyMap = {}, opts = {}) {
  const perSegment = opts.perSegment ?? 16;
  const normalThreshold = opts.normalThreshold ?? COMPOSITE_NORMAL_THRESHOLD;
  const largeThreshold = opts.largeThreshold ?? COMPOSITE_LARGE_THRESHOLD;
  const results = [];
  const failures = [];
  const missingBackdrop = [];
  const errors = [];
  const comps = isPlainObject(componentMap) ? componentMap : {};
  const samples = backdrop ? sampleBackdrop(validateBackdrop(backdrop).stops, perSegment) : null;

  for (const name of Object.keys(comps).sort()) {
    const c = comps[name];
    if (!isPlainObject(c) || c.textColor === undefined) continue;
    const ownBg = c.backgroundColor !== undefined ? tryParseColor(c.backgroundColor) : null;
    let surface = null;
    if (typeof c.onSurface === "string" && c.onSurface !== "") {
      const host = comps[c.onSurface];
      const hostBg = isPlainObject(host) && host.backgroundColor !== undefined ? tryParseColor(host.backgroundColor) : null;
      if (!hostBg) {
        errors.push(`ONSURFACE_UNKNOWN: ${name}.onSurface "${c.onSurface}" does not reference a component with a parseable backgroundColor.`);
        continue;
      }
      surface = hostBg;
    }
    // Layer stack from backdrop upward: [host surface?, own fill?]
    const layers = [surface, ownBg].filter(Boolean);
    const translucent = layers.some((l) => l.a < 1);
    if (!translucent) {
      if (!surface) continue; // opaque own fill: covered by the solid-pair checks
      // label on an opaque host surface: still check the declared pairing
    }
    const text = tryParseColor(c.textColor);
    if (!text) {
      errors.push(`COMPOSITE_INVALID_COLOR: ${name}.textColor "${c.textColor}" is not a parseable color.`);
      continue;
    }
    let bases;
    if (translucent) {
      if (!samples) {
        missingBackdrop.push(name);
        continue;
      }
      bases = samples;
    } else {
      bases = [{ r: 0, g: 0, b: 0, a: 1 }]; // unused: first layer is opaque and covers it
    }
    let minRatio = Infinity;
    let worst = bases[0];
    for (const base of bases) {
      let eff = base;
      for (const layer of layers) eff = compositeOver(layer, eff);
      const fg = text.a < 1 ? compositeOver(text, eff) : text;
      const ratio = ratioOf(fg, eff);
      if (ratio < minRatio) {
        minRatio = ratio;
        worst = base;
      }
    }
    const typo = typeof c.typography === "string" ? typographyMap[c.typography] : c.typography;
    const threshold = isLargeText(typo) ? largeThreshold : normalThreshold;
    const result = {
      component: name,
      minRatio: Number(minRatio.toFixed(4)),
      threshold,
      worstBackdropHex: translucent ? toHex(worst) : null,
      pass: minRatio >= threshold,
    };
    results.push(result);
    if (!result.pass) failures.push(result);
  }
  return { results, failures, missingBackdrop, errors };
}

function leafValue(node, rootTokens) {
  if (isPlainObject(node) && Object.hasOwn(node, "$value") && typeof node.$value === "string") {
    return resolveTokenValue(node.$value, rootTokens);
  }
  return undefined;
}

/** Builds the componentMap consumed by checkCompositeContrast from a tokens.json `component` layer. */
export function collectComponentSurfaces(tokens) {
  const out = {};
  const layer = tokens?.component;
  if (!isPlainObject(layer)) return out;
  for (const name of Object.keys(layer)) {
    if (name.startsWith("$") || FORBIDDEN_KEYS.has(name)) continue;
    const node = layer[name];
    if (!isPlainObject(node) || Object.hasOwn(node, "$value")) continue;
    const entry = {};
    for (const prop of ["backgroundColor", "textColor", "onSurface"]) {
      const v = leafValue(node[prop], tokens);
      if (v !== undefined) entry[prop] = v;
    }
    if (isPlainObject(node.typography)) {
      const fontSize = leafValue(node.typography["font-size"], tokens);
      const fontWeight = leafValue(node.typography["font-weight"], tokens);
      if (fontSize !== undefined || fontWeight !== undefined) entry.typography = { fontSize, fontWeight };
    }
    if (Object.keys(entry).length > 0) out[name] = entry;
  }
  return out;
}

export function checkSemanticContrast(semanticMap, modeLabel, minContrast = 4.5) {
  const failures = [];
  const checked = [];
  const pairs = [...FILL_CONTRAST_PAIRS];
  const seen = new Set(pairs.map(([fgKey, bgKey]) => `${fgKey}|${bgKey}`));

  const textKeys = new Set(["foreground", "muted-foreground"]);
  for (const cssKey of Object.keys(semanticMap)) {
    if (cssKey.startsWith("--color-") && cssKey.endsWith("-text")) {
      textKeys.add(cssKey.slice("--color-".length));
    }
  }
  for (const fgKey of textKeys) {
    for (const bgKey of SURFACE_CONTRAST_KEYS) {
      const pairId = `${fgKey}|${bgKey}`;
      if (!seen.has(pairId)) {
        seen.add(pairId);
        pairs.push([fgKey, bgKey]);
      }
    }
  }

  for (const [fgKey, bgKey] of pairs) {
    const fg = semanticMap[`--color-${fgKey}`];
    const bg = semanticMap[`--color-${bgKey}`];
    if (!fg || !bg) continue;
    const ratio = contrastRatio(fg, bg);
    if (ratio === null) continue;
    const rounded = Number(ratio.toFixed(2));
    checked.push({ mode: modeLabel, fg: fgKey, bg: bgKey, ratio: rounded });
    if (ratio < minContrast) {
      failures.push({
        mode: modeLabel,
        fg: `--color-${fgKey} (${fg})`,
        bg: `--color-${bgKey} (${bg})`,
        ratio: rounded,
        required: minContrast,
      });
    }
  }
  return { checked, failures };
}

/* ------------------------------------------------------------------ */
/* Frontend Craft checks — spec §3.4 (v3.5.0)                         */
/* ------------------------------------------------------------------ */

const EXEMPT_BODY_TEXT_KEYS = new Set(["--text-hero", "--text-wordmark"]);
const PLAIN_TEXT_SIZE_RE = /^\s*(\d+(?:\.\d+)?|\.\d+)\s*(rem|px)\s*$/i;
const MIN_TEXT_REM = 0.8125;
const MIN_TEXT_PX = 13;
const MAX_CONFIG_BYTES = 1024 * 1024;

function collectPlaceholderWarnings(node, segments, inheritedPlaceholder, inheritedHint, warnings) {
  if (!isPlainObject(node)) return;
  const ext = isPlainObject(node.$extensions) ? node.$extensions : null;
  const isPlaceholder =
    ext && Object.hasOwn(ext, "cf.placeholder")
      ? ext["cf.placeholder"] === true
      : inheritedPlaceholder;
  const hint =
    ext && typeof ext["cf.placeholderHint"] === "string" && ext["cf.placeholderHint"].trim() !== ""
      ? ext["cf.placeholderHint"].trim()
      : inheritedHint;

  if (Object.hasOwn(node, "$value")) {
    if (isPlaceholder) {
      const dotPath = segments.join(".");
      const suffix = hint ? ` (${hint})` : "";
      warnings.push({
        id: "PLACEHOLDER_TOKEN",
        path: dotPath,
        message: `Unresolved placeholder primitive token "${dotPath}" must be replaced from the project brief.${suffix}`,
      });
    }
    return;
  }

  for (const key of Object.keys(node)) {
    if (key.startsWith("$") || FORBIDDEN_KEYS.has(key)) continue;
    collectPlaceholderWarnings(node[key], [...segments, key], isPlaceholder, hint, warnings);
  }
}

function resolveSemanticForCraft(tokens, flattened) {
  if (flattened === undefined || flattened === null) {
    return isPlainObject(tokens) ? flattenLayer(tokens.semantic, tokens, []) : Object.create(null);
  }
  if (isPlainObject(flattened)) {
    if (Object.hasOwn(flattened, "semantic")) {
      return isPlainObject(flattened.semantic) ? flattened.semantic : Object.create(null);
    }
    if (
      Object.hasOwn(flattened, "primitive") ||
      Object.hasOwn(flattened, "component") ||
      Object.hasOwn(flattened, "darkSemantic")
    ) {
      return Object.create(null);
    }
    return flattened;
  }
  return Object.create(null);
}

/**
 * Evaluates Frontend Craft warnings (placeholders, font-family count, body text scale, small text).
 * Returns `{ warnings: Array<{ id: string, path: string, message: string }> }`.
 */
export function checkCraft(tokens, flattened) {
  const warnings = [];
  if (!isPlainObject(tokens)) {
    return { warnings };
  }

  if (isPlainObject(tokens.primitive)) {
    collectPlaceholderWarnings(tokens.primitive, ["primitive"], false, null, warnings);
  }

  const semanticMap = resolveSemanticForCraft(tokens, flattened);
  const rootExt = isPlainObject(tokens.$extensions) ? tokens.$extensions : null;
  const allowMono = rootExt?.["cf.allowMono"] === true;
  const dense = rootExt?.["cf.dense"] === true;

  const fontKeys = Object.keys(semanticMap).filter((k) => k.startsWith("--font-"));
  const maxFonts = allowMono ? 3 : 2;
  if (fontKeys.length > maxFonts) {
    warnings.push({
      id: "TYPO_FONT_FAMILY_LIMIT",
      path: "semantic.font",
      message: `Found ${fontKeys.length} semantic font families (${fontKeys.join(", ")}); limit is ${maxFonts}${
        allowMono ? " (cf.allowMono enabled)" : ' (set root $extensions["cf.allowMono"]: true for code/docs tools)'
      }.`,
    });
  }

  const textKeys = Object.keys(semanticMap).filter((k) => k.startsWith("--text-"));
  const bodyTextKeys = textKeys.filter((k) => !EXEMPT_BODY_TEXT_KEYS.has(k));
  const maxBodySteps = dense ? 4 : 3;
  if (bodyTextKeys.length > maxBodySteps) {
    warnings.push({
      id: "TYPO_BODY_SCALE_LIMIT",
      path: "semantic.text",
      message: `Found ${bodyTextKeys.length} semantic body text steps (${bodyTextKeys.join(", ")}); limit is ${maxBodySteps} (--text-hero and --text-wordmark are exempt${
        dense ? "; cf.dense allows max 4" : ""
      }).`,
    });
  }

  for (const key of textKeys) {
    const rawVal = semanticMap[key];
    if (typeof rawVal !== "string") continue;
    const match = PLAIN_TEXT_SIZE_RE.exec(rawVal);
    if (!match) continue;
    const amount = Number(match[1]);
    const unit = match[2].toLowerCase();
    const tooSmall = (unit === "rem" && amount < MIN_TEXT_REM) || (unit === "px" && amount < MIN_TEXT_PX);
    if (tooSmall) {
      warnings.push({
        id: "TYPO_SMALL_STEP",
        path: `semantic.text.${key.slice("--text-".length)}`,
        message: `Text token "${key}" resolves to "${rawVal.trim()}" (< ${MIN_TEXT_REM}rem / ${MIN_TEXT_PX}px minimum).`,
      });
    }
  }

  return { warnings };
}

export function compileTokens(tokens, options = {}) {
  const format = options.format ?? "tailwind-v4";
  const skipContrast = options.skipContrast ?? false;
  const minContrast = options.minContrast ?? 4.5;

  if (!isPlainObject(tokens)) {
    throw new Error("Token config must be a plain JSON object.");
  }

  for (const topKey of Object.keys(tokens)) {
    if (FORBIDDEN_KEYS.has(topKey)) {
      throw new Error(`Forbidden prototype key "${topKey}" in token config.`);
    }
  }

  const primitive = flattenLayer(tokens.primitive, tokens, ["primitive"]);
  const semantic = flattenLayer(tokens.semantic, tokens, []);
  const component = flattenLayer(tokens.component, tokens, []);
  const darkSemantic = flattenLayer(tokens.dark?.semantic, tokens, []);

  const contrastResults = [];
  const contrastFailures = [];

  if (!skipContrast) {
    const lightCheck = checkSemanticContrast(semantic, "light", minContrast);
    contrastResults.push(...lightCheck.checked);
    contrastFailures.push(...lightCheck.failures);

    if (Object.keys(darkSemantic).length > 0) {
      const mergedDark = { ...semantic, ...darkSemantic };
      const darkCheck = checkSemanticContrast(mergedDark, "dark", minContrast);
      contrastResults.push(...darkCheck.checked);
      contrastFailures.push(...darkCheck.failures);
    }
  }

  let compositeResults = [];
  if (!skipContrast) {
    const backdrop = tokens.backdrop === undefined ? null : validateBackdrop(tokens.backdrop);
    const composite = checkCompositeContrast(collectComponentSurfaces(tokens), backdrop, {}, {});
    compositeResults = composite.results;
    const problems = [];
    let code = null;
    if (composite.errors.length > 0) {
      code = "COMPOSITE_CONFIG_ERROR";
      problems.push(...composite.errors);
    }
    if (composite.missingBackdrop.length > 0) {
      code = "MISSING_BACKDROP";
      problems.push(
        `MISSING_BACKDROP: translucent fill(s) need a top-level "backdrop" ({kind, stops}) to be contrast-checked: ${composite.missingBackdrop.join(", ")}`
      );
    }
    if (composite.failures.length > 0) {
      code = code ?? "COMPOSITE_CONTRAST_FAIL";
      problems.push(
        `COMPOSITE_CONTRAST_FAIL:\n${composite.failures
          .map(
            (f) =>
              `  ${f.component} -> min ${f.minRatio}:1 over backdrop ${f.worstBackdropHex ?? "(opaque surface)"} (minimum ${f.threshold}:1)`
          )
          .join("\n")}`
      );
    }
    if (problems.length > 0 || contrastFailures.length > 0) {
      const parts = [];
      if (contrastFailures.length > 0) {
        const details = contrastFailures
          .map((f) => `  [${f.mode}] ${f.fg} on ${f.bg} -> ${f.ratio}:1 (minimum ${f.required}:1)`)
          .join("\n");
        parts.push(`WCAG contrast check failed:\n${details}`);
      }
      parts.push(...problems);
      const err = new Error(parts.join("\n"));
      err.code = contrastFailures.length > 0 && !code ? "WCAG_CONTRAST_FAIL" : code;
      err.compositeResults = compositeResults;
      err.contrastResults = contrastResults;
      throw err;
    }
  }

  const lines = [
    "/* Design Tokens - Auto-generated by cf-design-tokens */",
    "/* Source of truth: design/tokens.json (do not edit directly) */",
    "",
  ];

  if (Object.keys(primitive).length > 0) {
    lines.push("/* === PRIMITIVES === */", ":root {");
    for (const [k, v] of Object.entries(primitive)) lines.push(`  ${k}: ${v};`);
    lines.push("}", "");
  }

  if (Object.keys(semantic).length > 0) {
    lines.push("/* === SEMANTIC (LIGHT / DEFAULT) === */", ":root {");
    for (const [k, v] of Object.entries(semantic)) lines.push(`  ${k}: ${v};`);
    lines.push("}", "");
  }

  if (Object.keys(component).length > 0) {
    lines.push("/* === COMPONENT TOKENS === */", ":root {");
    for (const [k, v] of Object.entries(component)) lines.push(`  ${k}: ${v};`);
    lines.push("}", "");
  }

  if (Object.keys(darkSemantic).length > 0) {
    lines.push("/* === SEMANTIC (DARK OVERRIDES) === */", ".dark {");
    for (const [k, v] of Object.entries(darkSemantic)) lines.push(`  ${k}: ${v};`);
    lines.push("}", "");
  }

  if (format === "tailwind-v4") {
    const colorKeys = Object.keys(semantic).filter((k) => k.startsWith("--color-"));
    const fontKeys = Object.keys(semantic).filter((k) => k.startsWith("--font-"));
    const textKeys = Object.keys(semantic).filter((k) => k.startsWith("--text-"));
    const spacingKeys = Object.keys(semantic).filter((k) => k.startsWith("--spacing-"));
    const radiusKeys = Object.keys(primitive).filter((k) => k.startsWith("--primitive-radius-"));
    lines.push("/* === TAILWIND CSS V4 THEME MAPPING === */", "@theme inline {");
    for (const k of colorKeys) lines.push(`  ${k}: var(${k});`);
    for (const k of fontKeys) lines.push(`  ${k}: var(${k});`);
    for (const k of textKeys) lines.push(`  ${k}: var(${k});`);
    for (const k of spacingKeys) lines.push(`  ${k}: var(${k});`);
    for (const k of radiusKeys) {
      const shortName = k.replace("--primitive-radius-", "--radius-");
      lines.push(`  ${shortName}: var(${k});`);
    }
    lines.push("}", "");
  }

  const { warnings } = checkCraft(tokens, { primitive, semantic, component, darkSemantic });

  return {
    css: lines.join("\n"),
    counts: {
      primitive: Object.keys(primitive).length,
      semantic: Object.keys(semantic).length,
      component: Object.keys(component).length,
      dark: Object.keys(darkSemantic).length,
    },
    contrastResults,
    compositeResults,
    warnings,
  };
}

function isInsideRoot(root, target) {
  const rel = path.relative(root, target);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

function confineWorkspacePath(targetPath, { cwd = process.cwd(), mustExist = true } = {}) {
  if (typeof targetPath !== "string" || targetPath === "" || targetPath.includes("\0")) {
    throw new Error("A non-empty path without null bytes is required.");
  }
  const root = fs.realpathSync(cwd);
  const abs = path.resolve(cwd, targetPath);
  let real;
  if (fs.existsSync(abs)) {
    real = fs.realpathSync(abs);
  } else if (mustExist) {
    throw new Error(`Token file not found: ${abs}`);
  } else {
    const parts = [];
    let cur = abs;
    while (true) {
      let existsOnDisk = false;
      try {
        fs.lstatSync(cur);
        existsOnDisk = true;
      } catch {
        existsOnDisk = false;
      }
      if (existsOnDisk) break;
      const next = path.dirname(cur);
      if (next === cur) break;
      parts.unshift(path.basename(cur));
      cur = next;
    }
    let base;
    try {
      base = fs.realpathSync(cur);
    } catch {
      throw new Error(`PATH_OUTSIDE_WORKSPACE: Dangling or unreadable ancestor in path: ${targetPath}`);
    }
    real = path.join(base, ...parts);
  }
  if (!isInsideRoot(root, real)) {
    throw new Error(`PATH_OUTSIDE_WORKSPACE: Path resolves outside workspace root (${root}): ${targetPath}`);
  }
  return real;
}

function main() {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (err) {
    console.error(`CONFIG_ERROR: ${err.message}`);
    process.exit(2);
  }

  if (opts.help) {
    console.log(
      "Usage: node generate-tokens.mjs --config <tokens.json> [--out <tokens.css>] [--format css|tailwind-v4] [--skip-contrast] [--strict] [--json]"
    );
    process.exit(0);
  }

  if (!opts.config) {
    console.error("CONFIG_ERROR: --config <tokens.json> is required.");
    process.exit(2);
  }

  let configPath;
  try {
    configPath = confineWorkspacePath(opts.config, { cwd: process.cwd(), mustExist: true });
    const stat = fs.statSync(configPath);
    if (!stat.isFile()) {
      throw new Error(`Token path is not a file: ${configPath}`);
    }
    if (stat.size > MAX_CONFIG_BYTES) {
      throw new Error(`FILE_TOO_LARGE: Token file exceeds ${MAX_CONFIG_BYTES} bytes (${stat.size} bytes).`);
    }
  } catch (err) {
    console.error(`CONFIG_ERROR: ${err.message}`);
    process.exit(2);
  }

  let outPath = null;
  if (opts.out) {
    try {
      outPath = confineWorkspacePath(opts.out, { cwd: process.cwd(), mustExist: false });
    } catch (err) {
      console.error(`CONFIG_ERROR: ${err.message}`);
      process.exit(2);
    }
  }

  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(configPath, "utf8"));
  } catch (err) {
    console.error(`CONFIG_ERROR: Invalid JSON in ${configPath}: ${err.message}`);
    process.exit(2);
  }

  try {
    const result = compileTokens(parsed, opts);
    const warnings = result.warnings ?? [];

    if (opts.strict && warnings.length > 0) {
      const placeholderWarnings = warnings.filter((w) => w.id === "PLACEHOLDER_TOKEN");
      const hasPlaceholders = placeholderWarnings.length > 0;
      const failCode = hasPlaceholders ? "PLACEHOLDER_TOKENS_UNRESOLVED" : "CRAFT_WARNINGS";
      const failCount = hasPlaceholders ? placeholderWarnings.length : warnings.length;

      console.error(`FAIL ${failCode} (${failCount})`);
      for (const w of warnings) {
        console.error(`WARN [${w.id}] ${w.path}: ${w.message}`);
      }
      if (opts.json) {
        console.log(
          JSON.stringify(
            {
              status: "FAIL",
              code: failCode,
              message: `${failCode} (${failCount})`,
              counts: result.counts,
              contrastResults: result.contrastResults,
              compositeResults: result.compositeResults,
              warnings,
            },
            null,
            2
          )
        );
      }
      process.exit(1);
    }

    for (const w of warnings) {
      console.error(`WARN [${w.id}] ${w.path}: ${w.message}`);
    }

    if (outPath) {
      fs.mkdirSync(path.dirname(outPath), { recursive: true });
      fs.writeFileSync(outPath, result.css, "utf8");
    }
    if (opts.json) {
      const report = {
        status: "PASS",
        out: outPath,
        counts: result.counts,
        contrastResults: result.contrastResults,
        compositeResults: result.compositeResults,
        warnings,
      };
      if (!outPath) report.css = result.css;
      console.log(JSON.stringify(report, null, 2));
    } else if (outPath) {
      const compositeNote =
        result.compositeResults.length > 0
          ? `; ${result.compositeResults.length} composite surfaces verified (${result.compositeResults
              .map((r) => `${r.component} ${r.minRatio}:1`)
              .join(", ")})`
          : "";
      console.log(
        `PASS: Generated ${outPath} (${result.counts.primitive} primitive, ${result.counts.semantic} semantic, ${result.counts.component} component, ${result.counts.dark} dark; ${result.contrastResults.length} WCAG contrast pairs verified${compositeNote}).`
      );
    } else {
      process.stdout.write(result.css);
    }
    process.exit(0);
  } catch (err) {
    if (opts.json) {
      console.log(
        JSON.stringify(
          {
            status: "FAIL",
            code: err.code ?? "COMPILE_ERROR",
            message: err.message,
            contrastResults: err.contrastResults ?? [],
            compositeResults: err.compositeResults ?? [],
          },
          null,
          2
        )
      );
    }
    console.error(`FAIL: ${err.message}`);
    process.exit(1);
  }
}

function safeRealpath(targetPath) {
  try {
    return fs.realpathSync(targetPath);
  } catch {
    return path.resolve(targetPath);
  }
}

export function isDirectExecution(argv1 = process.argv[1], metaUrl = import.meta.url) {
  if (!argv1) return false;
  return safeRealpath(argv1) === safeRealpath(fileURLToPath(metaUrl));
}

if (isDirectExecution()) {
  main();
}
