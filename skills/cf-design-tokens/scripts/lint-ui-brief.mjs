#!/usr/bin/env node
/**
 * UI Brief Contract Linter (Zero Dependencies, Node >= 18) — Addendum B5
 *
 * Validates UI design/implementation briefs against the Code Factory UI Brief
 * contract:
 *  - Required sections/requirements: Platform, Page Structure, States
 *    (Loading, Error, Empty), Accessibility (WCAG / focus / contrast / label),
 *    Viewports (375, 768, 1440), and `data-testid` selectors.
 *  - Tokenized color discipline: flags raw `#hex` / `rgb()` / `rgba()` color
 *    literals in prose (never flagging markdown `#heading` anchors or fenced
 *    code blocks), distinguishing `OFF_PALETTE_COLOR` vs `RAW_COLOR_LITERAL`
 *    when `--tokens <tokens.json>` is supplied.
 *  - Targeted-edit scope clause when `--mode edit` is passed.
 *
 * Usage:
 *   node lint-ui-brief.mjs --file <brief.md> [--tokens <tokens.json>] [--mode create|edit] [--json]
 *
 * Exit codes: 0 PASS / 1 FAIL / 2 CONFIG_ERROR.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { parseColor, resolveTokenValue } from "./generate-tokens.mjs";

export const EXIT_PASS = 0;
export const EXIT_FAIL = 1;
export const EXIT_CONFIG = 2;
export const MAX_BRIEF_BYTES = 256 * 1024;
export const MAX_TOKENS_BYTES = 1024 * 1024;

const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const VALID_MODES = new Set(["create", "edit"]);
const FENCE_RE = /^\s{0,3}(`{3,}|~{3,})/;
const COLOR_LITERAL_RE =
  /(?<![&\w#])#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{4}|[0-9a-fA-F]{3})(?![0-9a-zA-Z_-])|\brgba?\([^()]*\)/gi;
const MD_LINK_DEST_RE = /\]\([^)]*\)/g;
const HTML_ENTITY_RE = /&#[0-9a-fA-F]+;/g;

const TARGETED_EDIT_SCOPE_RE =
  /targeted\s+edit\s*:\s*apply\s+only\s+the\s+specified\s+change\s+and\s+preserve\s+all\s+unrelated\s+layout\s*,\s*tokens\s*,?\s+and\s+behaviou?r/i;

export class BriefConfigError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "BriefConfigError";
    this.code = code;
    this.exitCode = EXIT_CONFIG;
  }
}

function isPlainObject(val) {
  return val !== null && typeof val === "object" && !Array.isArray(val);
}

function readRequiredFlagValue(argv, index, flag) {
  const val = argv[index];
  if (val === undefined || val === "" || val.startsWith("-")) {
    throw new BriefConfigError("CONFIG_ERROR", `Missing value for ${flag}.`);
  }
  return val;
}

export function parseArgs(argv) {
  const opts = {
    file: null,
    tokens: null,
    mode: "create",
    json: false,
    help: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--file" || arg === "-f") {
      opts.file = readRequiredFlagValue(argv, ++i, arg);
    } else if (arg === "--tokens" || arg === "-t") {
      opts.tokens = readRequiredFlagValue(argv, ++i, arg);
    } else if (arg === "--mode" || arg === "-m") {
      opts.mode = readRequiredFlagValue(argv, ++i, arg);
    } else if (arg === "--json") {
      opts.json = true;
    } else if (arg === "--help" || arg === "-h") {
      opts.help = true;
    } else {
      throw new BriefConfigError("CONFIG_ERROR", `Unknown argument: ${arg}`);
    }
  }
  if (!VALID_MODES.has(opts.mode)) {
    throw new BriefConfigError(
      "CONFIG_ERROR",
      `Invalid --mode "${opts.mode}". Expected "create" or "edit".`
    );
  }
  return opts;
}

function isInsideRoot(root, target) {
  const rel = path.relative(root, target);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

export function confineExistingFile(filePath, { cwd = process.cwd(), maxBytes = MAX_BRIEF_BYTES, label = "File" } = {}) {
  if (typeof filePath !== "string" || filePath === "" || filePath.includes("\0")) {
    throw new BriefConfigError("CONFIG_ERROR", `${label} path must be a non-empty string without null bytes.`);
  }
  const root = fs.realpathSync(cwd);
  const abs = path.resolve(cwd, filePath);
  if (!fs.existsSync(abs)) {
    throw new BriefConfigError("FILE_NOT_FOUND", `${label} not found: ${abs}`);
  }
  const real = fs.realpathSync(abs);
  if (!isInsideRoot(root, real)) {
    throw new BriefConfigError(
      "PATH_OUTSIDE_WORKSPACE",
      `${label} resolves outside workspace root (${root}): ${filePath}`
    );
  }
  const stat = fs.statSync(real);
  if (!stat.isFile()) {
    throw new BriefConfigError("CONFIG_ERROR", `${label} is not a regular file: ${real}`);
  }
  if (stat.size > maxBytes) {
    throw new BriefConfigError(
      "FILE_TOO_LARGE",
      `${label} exceeds maximum size of ${maxBytes} bytes (${stat.size} bytes).`
    );
  }
  return real;
}

export function normalizeColorLiteral(literal) {
  let s = String(literal).trim();
  if (/^#[0-9a-fA-F]{4}$/.test(s)) {
    s = `#${s
      .slice(1)
      .split("")
      .map((ch) => ch + ch)
      .join("")}`;
  }
  let c;
  try {
    c = parseColor(s);
  } catch {
    return null;
  }
  const a = typeof c.a === "number" ? Number(c.a.toFixed(3)) : 1;
  const r = Math.round(c.r);
  const g = Math.round(c.g);
  const b = Math.round(c.b);
  if (a >= 1) {
    const h = (n) => n.toString(16).padStart(2, "0");
    return `#${h(r)}${h(g)}${h(b)}`;
  }
  return `rgba(${r},${g},${b},${a})`;
}

function addPaletteEntry(palette, normalized, tokenPath) {
  if (!normalized) return;
  const existing = palette.get(normalized);
  if (existing) {
    if (!existing.includes(tokenPath)) existing.push(tokenPath);
  } else {
    palette.set(normalized, [tokenPath]);
  }
}

function collectTokenColors(node, rootTokens, segments, palette) {
  if (!isPlainObject(node)) return;
  for (const key of Object.keys(node)) {
    if (key.startsWith("$")) continue;
    if (FORBIDDEN_KEYS.has(key)) {
      throw new BriefConfigError("TOKENS_INVALID", `Forbidden prototype key "${key}" in tokens.json.`);
    }
    const child = node[key];
    const nextPath = [...segments, key];
    if (isPlainObject(child) && Object.hasOwn(child, "$value")) {
      if (typeof child.$value === "string") {
        let resolved;
        try {
          resolved = resolveTokenValue(child.$value, rootTokens);
        } catch (err) {
          throw new BriefConfigError("TOKENS_INVALID", `Invalid token "${nextPath.join(".")}": ${err.message}`);
        }
        const normalized = normalizeColorLiteral(resolved);
        if (normalized) {
          addPaletteEntry(palette, normalized, nextPath.join("."));
        }
      }
    } else if (isPlainObject(child)) {
      collectTokenColors(child, rootTokens, nextPath, palette);
    }
  }
}

/**
 * Resolves all color values in a W3C tokens.json object into a Map<normalizedColor, tokenPaths[]>.
 */
export function buildPaletteFromTokens(tokens) {
  if (!isPlainObject(tokens)) {
    throw new BriefConfigError("TOKENS_INVALID", "Tokens document must be a plain JSON object.");
  }
  for (const key of Object.keys(tokens)) {
    if (FORBIDDEN_KEYS.has(key)) {
      throw new BriefConfigError("TOKENS_INVALID", `Forbidden prototype key "${key}" in tokens.json.`);
    }
  }
  const palette = new Map();
  if (isPlainObject(tokens.primitive)) {
    collectTokenColors(tokens.primitive, tokens, ["primitive"], palette);
  }
  if (isPlainObject(tokens.semantic)) {
    collectTokenColors(tokens.semantic, tokens, ["semantic"], palette);
  }
  if (isPlainObject(tokens.component)) {
    collectTokenColors(tokens.component, tokens, ["component"], palette);
  }
  if (isPlainObject(tokens.dark?.semantic)) {
    collectTokenColors(tokens.dark.semantic, tokens, ["dark", "semantic"], palette);
  }
  if (Array.isArray(tokens.backdrop?.stops)) {
    for (let i = 0; i < tokens.backdrop.stops.length; i += 1) {
      const normalized = normalizeColorLiteral(tokens.backdrop.stops[i]);
      if (normalized) addPaletteEntry(palette, normalized, `backdrop.stops[${i}]`);
    }
  }
  return palette;
}

function splitProseLines(content) {
  const rawLines = String(content).split(/\r?\n/);
  const proseLines = [];
  let fence = null;
  for (let i = 0; i < rawLines.length; i += 1) {
    const line = rawLines[i];
    const m = FENCE_RE.exec(line);
    if (m) {
      const marker = m[1][0];
      if (fence === null) fence = marker;
      else if (marker === fence) fence = null;
      continue;
    }
    if (fence === null) {
      proseLines.push({ lineNumber: i + 1, text: line });
    }
  }
  return proseLines;
}

function extractSectionBody(proseLines, headingRe, inlineFieldRe) {
  for (let i = 0; i < proseLines.length; i += 1) {
    const text = proseLines[i].text;
    const inlineMatch = inlineFieldRe.exec(text);
    if (inlineMatch) {
      const collected = [text.slice(inlineMatch.index + inlineMatch[0].length)];
      for (let j = i + 1; j < proseLines.length; j += 1) {
        const next = proseLines[j].text;
        if (/^\s*#{1,6}\s+/.test(next)) break;
        if (next.trim() === "" && collected.some((c) => c.trim().length > 0)) break;
        collected.push(next);
      }
      return collected.join("\n");
    }
    if (headingRe.test(text)) {
      const collected = [];
      for (let j = i + 1; j < proseLines.length; j += 1) {
        const next = proseLines[j].text;
        if (/^\s*#{1,6}\s+/.test(next)) break;
        collected.push(next);
      }
      return collected.join("\n");
    }
  }
  return null;
}

function hasPopulatedSection(proseLines, headingRe, inlineFieldRe) {
  const body = extractSectionBody(proseLines, headingRe, inlineFieldRe);
  if (body === null) return false;
  return body.replace(/\|/g, "").trim().length > 0;
}

function maskMarkdownNonColorSyntax(line) {
  return line
    .replace(MD_LINK_DEST_RE, (m) => "](" + " ".repeat(Math.max(0, m.length - 3)) + ")")
    .replace(HTML_ENTITY_RE, (m) => " ".repeat(m.length));
}

export function extractBriefColorLiterals(proseLines) {
  const hits = [];
  for (const { lineNumber, text } of proseLines) {
    const masked = maskMarkdownNonColorSyntax(text);
    COLOR_LITERAL_RE.lastIndex = 0;
    let m;
    while ((m = COLOR_LITERAL_RE.exec(masked)) !== null) {
      const normalized = normalizeColorLiteral(m[0]);
      if (normalized) {
        hits.push({ line: lineNumber, raw: m[0], normalized });
      }
    }
  }
  return hits;
}

/**
 * Pure brief linter. Returns `{ passed: boolean, findings: Array<{ id, line, message, literal? }> }`.
 */
export function lintBriefContent(content, { mode = "create", palette = null } = {}) {
  const findings = [];
  const proseLines = splitProseLines(content);
  const proseText = proseLines.map((l) => l.text).join("\n");

  // 1. Platform
  const hasPlatform = hasPopulatedSection(
    proseLines,
    /^\s*#{1,6}\s+.*\bplatform\b/i,
    /^\s*(?:[-*]\s+)?(?:\*\*)?platform(?:\*\*)?\s*:|^\s*\|\s*(?:\*\*)?platform(?:\*\*)?\s*\|/i
  );
  if (!hasPlatform) {
    findings.push({
      id: "BRIEF_MISSING_PLATFORM",
      line: null,
      message: "Missing required Platform section or field (specify target platform, e.g. Web / Next.js / mobile).",
    });
  }

  // 2. Page Structure
  const hasStructure = hasPopulatedSection(
    proseLines,
    /^\s*#{1,6}\s+.*\b(?:page\s+structure|structure|opening-screen\s+contract)\b/i,
    /^\s*(?:[-*]\s+)?(?:\*\*)?(?:page\s+structure|structure|opening-screen\s+contract)(?:\*\*)?\s*:|^\s*\|\s*(?:\*\*)?(?:page\s+structure|structure|opening-screen\s+contract)(?:\*\*)?\s*\|/i
  );
  if (!hasStructure) {
    findings.push({
      id: "BRIEF_MISSING_STRUCTURE",
      line: null,
      message: "Missing required Page Structure section or field (outline layout regions and section hierarchy).",
    });
  }

  // 3. States: Loading, Error, Empty
  const statesBody = extractSectionBody(
    proseLines,
    /^\s*#{1,6}\s+.*\bstates?\b/i,
    /^\s*(?:[-*]\s+)?(?:\*\*)?(?:ui\s+)?states?(?:\*\*)?\s*:|^\s*\|\s*(?:\*\*)?(?:ui\s+)?states?(?:\*\*)?\s*\|/i
  );
  if (statesBody === null) {
    findings.push({
      id: "BRIEF_MISSING_STATES",
      line: null,
      message: "Missing required States section covering Loading, Error, and Empty states.",
    });
  } else {
    const missingStates = [];
    if (!/\bloading\b/i.test(statesBody)) missingStates.push("Loading");
    if (!/\berror\b/i.test(statesBody)) missingStates.push("Error");
    if (!/\bempty\b/i.test(statesBody)) missingStates.push("Empty");
    if (missingStates.length > 0) {
      findings.push({
        id: "BRIEF_MISSING_STATES",
        line: null,
        message: `States section is missing required UI state(s): ${missingStates.join(", ")}.`,
      });
    }
  }

  // 4. Accessibility (WCAG / focus / contrast / label)
  const hasA11yHeadingOrTerm = /\b(?:accessibility|a11y|wcag)\b/i.test(proseText);
  const hasA11yRequirement =
    /\b(?:wcag|focus-visible|focus\s+ring|focus|contrast|aria-[a-z-]+|label|keyboard|44px|tap\s+target)\b/i.test(
      proseText
    );
  if (!hasA11yHeadingOrTerm || !hasA11yRequirement) {
    findings.push({
      id: "BRIEF_MISSING_ACCESSIBILITY",
      line: null,
      message:
        "Missing required Accessibility specification (WCAG 2.1 AA contrast, keyboard focus-visible, form labels/ARIA).",
    });
  }

  // 5. Responsive Viewports (375, 768, 1440)
  const missingViewports = [];
  for (const vp of ["375", "768", "1440"]) {
    if (!new RegExp(`\\b${vp}(?:px)?\\b`, "i").test(proseText)) {
      missingViewports.push(`${vp}px`);
    }
  }
  if (missingViewports.length > 0) {
    findings.push({
      id: "BRIEF_MISSING_VIEWPORTS",
      line: null,
      message: `Missing required responsive viewport specification(s): ${missingViewports.join(", ")} (375, 768, 1440 required).`,
    });
  }

  // 6. data-testid selectors
  if (!/\bdata-testid\b/i.test(proseText)) {
    findings.push({
      id: "BRIEF_MISSING_TESTIDS",
      line: null,
      message: "Missing required `data-testid` selector contract for interactive elements.",
    });
  }

  // 7. Raw / off-palette color literals in prose
  const colorHits = extractBriefColorLiterals(proseLines);
  for (const hit of colorHits) {
    if (palette instanceof Map) {
      const matchingTokens = palette.get(hit.normalized);
      if (!matchingTokens) {
        findings.push({
          id: "OFF_PALETTE_COLOR",
          line: hit.line,
          literal: hit.raw,
          message: `Off-palette color literal "${hit.raw}" (${hit.normalized}) is not defined in tokens.json; reference a semantic token name instead.`,
        });
      } else {
        findings.push({
          id: "RAW_COLOR_LITERAL",
          line: hit.line,
          literal: hit.raw,
          message: `Raw color literal "${hit.raw}" found; reference token name (${matchingTokens.slice(0, 2).join(" or ")}) instead of raw color values.`,
        });
      }
    } else {
      findings.push({
        id: "RAW_COLOR_LITERAL",
        line: hit.line,
        literal: hit.raw,
        message: `Raw color literal "${hit.raw}" found; reference semantic/component token names from DESIGN.md or design/tokens.json instead.`,
      });
    }
  }

  // 8. Targeted-edit scope clause when --mode edit
  if (mode === "edit" && !TARGETED_EDIT_SCOPE_RE.test(proseText)) {
    findings.push({
      id: "BRIEF_MISSING_EDIT_SCOPE",
      line: null,
      message:
        'Edit brief must include the targeted-edit scope clause: "Targeted edit: apply only the specified change and preserve all unrelated layout, tokens, and behaviour".',
    });
  }

  return {
    passed: findings.length === 0,
    findings,
  };
}

export function lintBriefFile({ file, tokens = null, mode = "create", cwd = process.cwd() }) {
  const resolvedBrief = confineExistingFile(file, { cwd, maxBytes: MAX_BRIEF_BYTES, label: "Brief file" });
  const content = fs.readFileSync(resolvedBrief, "utf8");

  let resolvedTokens = null;
  let palette = null;
  if (tokens) {
    resolvedTokens = confineExistingFile(tokens, { cwd, maxBytes: MAX_TOKENS_BYTES, label: "Tokens file" });
    let parsedTokens;
    try {
      parsedTokens = JSON.parse(fs.readFileSync(resolvedTokens, "utf8"));
    } catch (err) {
      throw new BriefConfigError("TOKENS_INVALID", `Malformed JSON in ${resolvedTokens}: ${err.message}`);
    }
    palette = buildPaletteFromTokens(parsedTokens);
  }

  const result = lintBriefContent(content, { mode, palette });
  return {
    status: result.passed ? "PASS" : "FAIL",
    file: path.relative(fs.realpathSync(cwd), resolvedBrief) || path.basename(resolvedBrief),
    mode,
    tokens: resolvedTokens ? path.relative(fs.realpathSync(cwd), resolvedTokens) : null,
    errors: result.findings.length,
    findings: result.findings,
  };
}

function main() {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (err) {
    console.error(`CONFIG_ERROR: ${err.message}`);
    process.exit(EXIT_CONFIG);
  }

  if (opts.help) {
    console.log(
      "Usage: node lint-ui-brief.mjs --file <brief.md> [--tokens <tokens.json>] [--mode create|edit] [--json]"
    );
    process.exit(EXIT_PASS);
  }

  if (!opts.file) {
    console.error("CONFIG_ERROR: --file <brief.md> is required.");
    process.exit(EXIT_CONFIG);
  }

  let report;
  try {
    report = lintBriefFile({
      file: opts.file,
      tokens: opts.tokens,
      mode: opts.mode,
      cwd: process.cwd(),
    });
  } catch (err) {
    const code = err instanceof BriefConfigError ? err.code : "CONFIG_ERROR";
    console.error(`CONFIG_ERROR [${code}]: ${err.message}`);
    process.exit(EXIT_CONFIG);
  }

  if (opts.json) {
    console.log(JSON.stringify(report, null, 2));
  } else if (report.status === "PASS") {
    console.log(`PASS: ${report.file} (${report.mode} mode) — 0 UI brief violations.`);
  } else {
    console.error(`FAIL: ${report.file} (${report.errors} violation(s)):`);
    for (const f of report.findings) {
      const loc = f.line ? `:${f.line}` : "";
      console.error(`  - ${report.file}${loc} [${f.id}] ${f.message}`);
    }
  }

  process.exit(report.status === "PASS" ? EXIT_PASS : EXIT_FAIL);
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
