#!/usr/bin/env node
/**
 * DESIGN.md -> design/tokens.json Bridge (Zero Dependencies, spec §3.2/§3.3, ADR-0010)
 *
 * Converts the upstream-parsed DESIGN.md model into the existing 3-layer tokens.json
 * (primitive / semantic / component + dark.semantic + backdrop). Deterministic output:
 * keys sorted, 2-space JSON, trailing newline. The bridge never invents tokens from prose.
 *
 * Usage:
 *   node design-bridge.mjs --file DESIGN.md --out design/tokens.json [--check] [--json]
 *
 * Exit codes: 0 PASS / 1 FAIL (EXTENSION_INVALID, UPSTREAM_LINT_ERROR, drift) / 2 CONFIG_ERROR.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { AdapterError, buildModel, confinePath } from "./designmd-adapter.mjs";
import { parseColor } from "./generate-tokens.mjs";

const SAFE_KEY_RE = /^[a-zA-Z0-9_-]+$/;
const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const OPAQUE_HEX_RE = /^#[0-9A-Fa-f]{6}$/;
const BLUR_RE = /^(\d{1,3})px$/;
const CSS_GUARD_RE = /[;{}<>\r\n\0]|url\s*\(|javascript:|vbscript:|expression\s*\(|\/\*|\*\//i;
const REF_RE = /^\{([a-z]+)\.([a-zA-Z0-9_-]+)\}$/;
const KNOWN_EXTENSIONS = new Set(["x-cf-backdrop", "x-cf-elevation", "x-cf-semantic", "x-cf-dark"]);
const ELEVATION_PROPS = new Set(["blur", "fill", "border", "shadow"]);
const SECTION_TO_LAYER = {
  colors: "primitive.color",
  rounded: "primitive.radius",
  spacing: "primitive.spacing",
  typography: "primitive.typography",
};
const TYPO_LEAVES = [
  ["fontFamily", "font-family", "fontFamily"],
  ["fontSize", "font-size", "dimension"],
  ["fontWeight", "font-weight", "fontWeight"],
  ["lineHeight", "line-height", "dimension"],
  ["letterSpacing", "letter-spacing", "dimension"],
];
/** [alias, ...source color names] — first existing source wins (spec §3.3). */
const DEFAULT_SEMANTIC_ALIASES = [
  ["background", "background", "surface"],
  ["foreground", "on-background", "on-surface"],
  ["primary", "primary"],
  ["primary-foreground", "on-primary"],
  ["surface", "surface"],
  ["surface-elevated", "surface-container-high"],
  ["card", "surface-container"],
  ["muted", "surface-container"],
  ["muted-foreground", "on-surface-variant"],
  ["border", "outline-variant"],
  ["ring", "primary"],
];

export class BridgeError extends Error {
  constructor(code, message, exitCode = 1) {
    super(message);
    this.name = "BridgeError";
    this.code = code;
    this.exitCode = exitCode;
  }
}

function isPlainObject(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

function assertKey(key, where) {
  if (typeof key !== "string" || FORBIDDEN_KEYS.has(key) || !SAFE_KEY_RE.test(key)) {
    throw new BridgeError("EXTENSION_INVALID", `Invalid token key "${key}" in ${where}.`);
  }
}

function invalid(msg) {
  return new BridgeError("EXTENSION_INVALID", msg);
}

/** Emits `#rrggbb` for opaque colors and `rgba(r, g, b, a)` for translucent ones. */
export function colorValue(c) {
  const a = typeof c.a === "number" ? c.a : 1;
  if (a >= 1) {
    const h = (n) => Math.round(n).toString(16).padStart(2, "0");
    return `#${h(c.r)}${h(c.g)}${h(c.b)}`;
  }
  return `rgba(${c.r}, ${c.g}, ${c.b}, ${a})`;
}

function rewriteRef(value, model, where) {
  const m = REF_RE.exec(value);
  if (!m) return null;
  const [, section, name] = m;
  const layer = SECTION_TO_LAYER[section];
  if (!layer) return null;
  if (!model[section] || !Object.hasOwn(model[section], name)) {
    throw new BridgeError("UPSTREAM_LINT_ERROR", `Unresolved reference ${value} in ${where}.`);
  }
  return { section, name, ref: `{${layer}.${name}}` };
}

function safeCssString(value, where) {
  if (typeof value !== "string" || CSS_GUARD_RE.test(value)) {
    throw invalid(`Unsafe value ${JSON.stringify(value)} in ${where}.`);
  }
  return value.trim();
}

function colorOrRef(value, model, where) {
  if (typeof value !== "string") throw invalid(`${where} must be a color string or {colors.*} reference.`);
  const ref = rewriteRef(value.trim(), model, where);
  if (ref) {
    if (ref.section !== "colors") throw invalid(`${where} must reference {colors.*}.`);
    return ref.ref;
  }
  try {
    parseColor(value);
  } catch {
    throw invalid(`${where} value ${JSON.stringify(value)} is not a parseable color.`);
  }
  return value.trim();
}

/** Validates x-cf-* extensions (spec §3.2). Returns { backdrop, elevation, semantic, dark, warnings }. */
export function validateExtensions(extensions, model) {
  const ext = isPlainObject(extensions) ? extensions : {};
  const warnings = [];
  for (const key of Object.keys(ext).sort()) {
    if (!KNOWN_EXTENSIONS.has(key)) {
      warnings.push({ code: "UNKNOWN_CF_EXTENSION", message: `Unknown extension key "${key}" ignored.` });
    }
  }

  let backdrop = null;
  if (ext["x-cf-backdrop"] !== undefined) {
    const b = ext["x-cf-backdrop"];
    if (!isPlainObject(b)) throw invalid("x-cf-backdrop must be a mapping {kind, stops}.");
    for (const k of Object.keys(b)) {
      if (k !== "kind" && k !== "stops") throw invalid(`x-cf-backdrop: unknown key "${k}".`);
    }
    if (!["gradient", "solid", "sampled-image"].includes(b.kind)) {
      throw invalid("x-cf-backdrop.kind must be gradient | solid | sampled-image.");
    }
    if (!Array.isArray(b.stops) || b.stops.length < 1 || b.stops.length > 12) {
      throw invalid("x-cf-backdrop.stops must contain 1-12 entries.");
    }
    for (const s of b.stops) {
      if (typeof s !== "string" || !OPAQUE_HEX_RE.test(s)) {
        throw invalid(`x-cf-backdrop.stops entry ${JSON.stringify(s)} must be an opaque #RRGGBB color.`);
      }
    }
    if (b.kind === "solid" && b.stops.length !== 1) throw invalid("x-cf-backdrop kind solid requires exactly 1 stop.");
    if (b.kind === "sampled-image" && b.stops.length < 2) {
      throw invalid("x-cf-backdrop kind sampled-image requires at least 2 stops (darkest and lightest).");
    }
    backdrop = { kind: b.kind, stops: b.stops.map((s) => s.toLowerCase()) };
  }

  let elevation = null;
  if (ext["x-cf-elevation"] !== undefined) {
    const e = ext["x-cf-elevation"];
    if (!isPlainObject(e)) throw invalid("x-cf-elevation must be a mapping of named levels.");
    elevation = {};
    for (const name of Object.keys(e)) {
      assertKey(name, "x-cf-elevation");
      const level = e[name];
      if (!isPlainObject(level) || Object.keys(level).length === 0) {
        throw invalid(`x-cf-elevation.${name} must be a non-empty mapping.`);
      }
      const out = {};
      for (const [prop, val] of Object.entries(level)) {
        const where = `x-cf-elevation.${name}.${prop}`;
        if (!ELEVATION_PROPS.has(prop)) throw invalid(`${where}: unknown property (allowed: blur, fill, border, shadow).`);
        if (typeof val !== "string") throw invalid(`${where} must be a string.`);
        if (prop === "blur") {
          const m = BLUR_RE.exec(val.trim());
          if (!m || Number(m[1]) > 200) throw invalid(`${where} must match ^\\d{1,3}px$ and be <= 200px.`);
          out.blur = { $type: "dimension", $value: val.trim() };
        } else if (prop === "fill") {
          try {
            parseColor(val);
          } catch {
            throw invalid(`${where} value ${JSON.stringify(val)} is not a parseable color.`);
          }
          out.fill = { $type: "color", $value: val.trim() };
        } else {
          out[prop] = { $type: prop === "shadow" ? "shadow" : "border", $value: safeCssString(val, where) };
        }
      }
      elevation[name] = out;
    }
  }

  const mapColors = (key) => {
    if (ext[key] === undefined) return null;
    const src = ext[key];
    if (!isPlainObject(src)) throw invalid(`${key} must be a mapping of semantic color names.`);
    const out = {};
    for (const [k, v] of Object.entries(src)) {
      assertKey(k, key);
      out[k] = colorOrRef(v, model, `${key}.${k}`);
    }
    return out;
  };

  return { backdrop, elevation, semantic: mapColors("x-cf-semantic"), dark: mapColors("x-cf-dark"), warnings };
}

function dimensionToken(value) {
  return { $type: "dimension", $value: String(value) };
}

function typographyGroup(t) {
  const group = { $type: "typography" };
  for (const [src, leaf, type] of TYPO_LEAVES) {
    if (t[src] === undefined || t[src] === null) continue;
    group[leaf] = { $type: type, $value: String(t[src]) };
  }
  return group;
}

function componentProp(value, model, where) {
  if (isPlainObject(value)) {
    if (typeof value.r === "number") return { $type: "color", $value: colorValue(value) };
    throw invalid(`Unsupported value at ${where}.`);
  }
  if (typeof value === "number") return { $value: String(value) };
  if (typeof value !== "string") throw invalid(`Unsupported value at ${where}.`);
  const ref = rewriteRef(value.trim(), model, where);
  if (ref) {
    if (ref.section === "typography") {
      const group = { $type: "typography" };
      for (const [src, leaf, type] of TYPO_LEAVES) {
        if (model.typography[ref.name]?.[src] === undefined) continue;
        group[leaf] = { $type: type, $value: `{primitive.typography.${ref.name}.${leaf}}` };
      }
      return group;
    }
    const type = ref.section === "colors" ? "color" : "dimension";
    return { $type: type, $value: ref.ref };
  }
  return { $value: safeCssString(value, where) };
}

/**
 * Pure mapping ModelJSON -> { tokens, warnings }. Throws BridgeError on
 * EXTENSION_INVALID / UPSTREAM_LINT_ERROR.
 */
export function buildTokens(model) {
  if (!isPlainObject(model)) throw new BridgeError("UPSTREAM_LINT_ERROR", "Model must be an object.");
  const blocking = (model.findings ?? []).filter((f) => f.severity === "error");
  if (blocking.length > 0) {
    throw new BridgeError(
      "UPSTREAM_LINT_ERROR",
      `Upstream lint reported ${blocking.length} error(s):\n${blocking
        .map((f) => `  - ${f.path ? `${f.path}: ` : ""}${f.message}${f.rule ? ` [${f.rule}]` : ""}`)
        .join("\n")}`
    );
  }
  const m = {
    colors: model.colors ?? {},
    typography: model.typography ?? {},
    rounded: model.rounded ?? {},
    spacing: model.spacing ?? {},
    components: model.components ?? {},
  };
  const ext = validateExtensions(model.extensions, m);

  const primitive = {};
  const color = {};
  for (const [name, c] of Object.entries(m.colors)) {
    assertKey(name, "colors");
    color[name] = { $type: "color", $value: colorValue(c) };
  }
  if (Object.keys(color).length) primitive.color = color;
  const typography = {};
  for (const [name, t] of Object.entries(m.typography)) {
    assertKey(name, "typography");
    typography[name] = typographyGroup(t);
  }
  if (Object.keys(typography).length) primitive.typography = typography;
  const radius = {};
  for (const [name, v] of Object.entries(m.rounded)) {
    assertKey(name, "rounded");
    radius[name] = dimensionToken(safeCssString(String(v), `rounded.${name}`));
  }
  if (Object.keys(radius).length) primitive.radius = radius;
  const spacing = {};
  for (const [name, v] of Object.entries(m.spacing)) {
    assertKey(name, "spacing");
    spacing[name] = dimensionToken(safeCssString(String(v), `spacing.${name}`));
  }
  if (Object.keys(spacing).length) primitive.spacing = spacing;

  const semanticColor = {};
  for (const [alias, ...sources] of DEFAULT_SEMANTIC_ALIASES) {
    const src = sources.find((s) => Object.hasOwn(m.colors, s));
    if (src) semanticColor[alias] = { $type: "color", $value: `{primitive.color.${src}}` };
  }
  for (const [k, v] of Object.entries(ext.semantic ?? {})) semanticColor[k] = { $type: "color", $value: v };

  const component = {};
  for (const [name, props] of Object.entries(m.components)) {
    assertKey(name, "components");
    const node = {};
    for (const [prop, val] of Object.entries(props ?? {})) {
      assertKey(prop, `components.${name}`);
      node[prop] = componentProp(val, m, `components.${name}.${prop}`);
    }
    component[name] = node;
  }
  if (ext.elevation) {
    if (Object.hasOwn(component, "elevation")) {
      throw invalid('x-cf-elevation conflicts with a component named "elevation".');
    }
    component.elevation = ext.elevation;
  }

  const tokens = {};
  if (Object.keys(primitive).length) tokens.primitive = primitive;
  if (Object.keys(semanticColor).length) tokens.semantic = { color: semanticColor };
  if (Object.keys(component).length) tokens.component = component;
  if (ext.dark && Object.keys(ext.dark).length) {
    const dark = {};
    for (const [k, v] of Object.entries(ext.dark)) dark[k] = { $type: "color", $value: v };
    tokens.dark = { semantic: { color: dark } };
  }
  if (ext.backdrop) tokens.backdrop = ext.backdrop;
  return { tokens, warnings: ext.warnings };
}

function sortDeep(value) {
  if (Array.isArray(value)) return value.map(sortDeep);
  if (isPlainObject(value)) {
    const out = {};
    for (const k of Object.keys(value).sort()) out[k] = sortDeep(value[k]);
    return out;
  }
  return value;
}

export function serializeTokens(tokens) {
  return `${JSON.stringify(sortDeep(tokens), null, 2)}\n`;
}

/* ------------------------------------------------------------------ */
/* CLI                                                                */
/* ------------------------------------------------------------------ */

const USAGE = "Usage: node design-bridge.mjs --file <DESIGN.md> --out <design/tokens.json> [--check] [--json]";

function readRequiredFlagValue(argv, index, flag) {
  const val = argv[index];
  if (val === undefined || val === "" || val.startsWith("-")) {
    throw new BridgeError("CONFIG_ERROR", `Missing value for ${flag}.`, 2);
  }
  return val;
}

export function parseArgs(argv) {
  const opts = { file: null, out: null, check: false, json: false, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--file") opts.file = readRequiredFlagValue(argv, ++i, arg);
    else if (arg === "--out") opts.out = readRequiredFlagValue(argv, ++i, arg);
    else if (arg === "--check") opts.check = true;
    else if (arg === "--json") opts.json = true;
    else if (arg === "--help" || arg === "-h") opts.help = true;
    else throw new BridgeError("CONFIG_ERROR", `Unknown argument: ${arg}`, 2);
  }
  if (!opts.help && (!opts.file || !opts.out)) {
    throw new BridgeError("CONFIG_ERROR", "--file <DESIGN.md> and --out <tokens.json> are required.", 2);
  }
  return opts;
}

/** Runs the bridge. Returns { status, code?, out, written, drift, warnings }. Throws Adapter/BridgeError. */
export async function runBridge(opts, { cwd = process.cwd(), home, importer } = {}) {
  const outPath = confinePath(opts.out, { cwd, mustExist: false });
  const { model } = await buildModel(opts.file, { cwd, home, importer });
  const { tokens, warnings } = buildTokens(model);
  const text = serializeTokens(tokens);
  if (opts.check) {
    const current = fs.existsSync(outPath) ? fs.readFileSync(outPath, "utf8") : null;
    const drift = current !== text;
    return { status: drift ? "FAIL" : "PASS", code: drift ? "TOKENS_DRIFT" : undefined, out: outPath, written: false, drift, warnings };
  }
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, text, "utf8");
  return { status: "PASS", out: outPath, written: true, drift: false, warnings };
}

export async function main(argv = process.argv.slice(2)) {
  let opts;
  try {
    opts = parseArgs(argv);
  } catch (err) {
    process.stderr.write(`${JSON.stringify({ code: err.code ?? "CONFIG_ERROR", message: err.message })}\n`);
    process.exitCode = 2;
    return;
  }
  if (opts.help) {
    process.stdout.write(`${USAGE}\n`);
    process.exitCode = 0;
    return;
  }
  try {
    const res = await runBridge(opts);
    if (opts.json) process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
    for (const w of res.warnings) process.stderr.write(`WARN ${w.code}: ${w.message}\n`);
    if (res.status === "PASS") {
      if (!opts.json) {
        process.stdout.write(
          opts.check ? `PASS: ${res.out} is up to date.\n` : `PASS: Wrote ${res.out}\n`
        );
      }
      process.exitCode = 0;
    } else {
      process.stderr.write(`${JSON.stringify({ code: res.code, message: `${res.out} differs from the DESIGN.md bridge output. Re-run without --check.` })}\n`);
      process.exitCode = 1;
    }
  } catch (err) {
    const code = err.code ?? "UPSTREAM_PARSE_ERROR";
    process.stderr.write(`${JSON.stringify({ code, message: err.message })}\n`);
    process.exitCode = err instanceof AdapterError || err instanceof BridgeError ? err.exitCode : 1;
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
  await main();
}
