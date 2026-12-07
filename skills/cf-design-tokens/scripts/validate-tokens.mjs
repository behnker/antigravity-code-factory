#!/usr/bin/env node
/**
 * Design Token Usage Validator (Zero Dependencies)
 *
 * Detects hardcoded color values and arbitrary Tailwind bracket values
 * (e.g., bg-[#123456], text-[13px], color: #ff0000, rgb(...)) while
 * safely ignoring #anchor links, comments (including multiline /* ... * /),
 * SVG data, and token definition files.
 *
 * Usage:
 *   node validate-tokens.mjs --dir src/ [--ignore generated] [--json]
 *   node validate-tokens.mjs --design-md DESIGN.md [--dir src/] [--json]   (v3.3.0 prose-literal lint)
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { AdapterError, buildModel } from "./designmd-adapter.mjs";
import { parseColor } from "./generate-tokens.mjs";

const SCAN_EXTENSIONS = new Set([".css", ".scss", ".tsx", ".jsx", ".ts", ".js"]);
const DEFAULT_IGNORE_DIRS = new Set([
  "node_modules",
  ".git",
  ".next",
  "dist",
  "build",
  "coverage",
  ".tmp",
]);

const SKIP_FILE_PATTERNS = [
  /\.min\.(css|js)$/,
  /\.test\.(ts|tsx|js|jsx|mjs)$/,
  /\.spec\.(ts|tsx|js|jsx|mjs)$/,
  /(?:^|[\\/])tailwind\.config\./,
  /(?:^|[\\/])tokens\.(css|json)$/,
  /(?:^|[\\/])globals\.css$/,
];

const IGNORE_FILE_DIRECTIVE_RE = /^\s*(?:\/\/|\/\*)\s*@tokens-ignore-file\b/m;
const IGNORE_LINE_DIRECTIVE_RE = /(?:\/\/|\/\*)\s*@tokens-ignore-line\b/;

const RULES = [
  {
    id: "tailwind-arbitrary-color",
    regex:
      /\b(?:bg|text|border|ring|fill|stroke|from|via|to|outline|shadow)-\[(?:#[0-9a-fA-F]{3,8}|rgba?\([^[\]]+\)|hsla?\([^[\]]+\))\]/g,
    message: "Arbitrary Tailwind color literal bypasses design tokens",
    suggestion: "Bind a semantic color in design/tokens.json and use the theme utility class",
  },
  {
    id: "tailwind-arbitrary-size",
    regex: /\b(?:p|px|py|pt|pr|pb|pl|m|mx|my|mt|mr|mb|ml|gap|text|rounded)-\[\d+(?:\.\d+)?px\]/g,
    message: "Arbitrary Tailwind pixel bracket bypasses spacing/typography scale",
    suggestion: "Use a standard Tailwind spacing/type scale token or semantic token",
  },
  {
    id: "css-raw-hex",
    regex:
      /(?:^|[\s{;])(?:color|background|background-color|border-color|outline-color|fill|stroke)\s*:\s*#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b/gi,
    message: "Hardcoded CSS hex color declaration",
    suggestion: "Replace with var(--color-*) semantic token",
  },
  {
    id: "css-raw-rgb-hsl",
    regex:
      /(?:^|[\s{;])(?:color|background|background-color|border-color|fill|stroke)\s*:\s*(?:rgba?|hsla?)\s*\([^)]+\)/gi,
    message: "Hardcoded CSS rgb/hsl color declaration",
    suggestion: "Replace with var(--color-*) semantic token",
  },
  {
    id: "inline-style-hex",
    regex:
      /\b(?:color|backgroundColor|borderColor|outlineColor)\s*:\s*["']#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})["']/g,
    message: "Hardcoded hex color in JSX inline style object",
    suggestion: "Use a Tailwind semantic utility class or var(--color-*) token",
  },
];

function readRequiredFlagValue(argv, index, flag) {
  const val = argv[index];
  if (val === undefined || val === "" || val.startsWith("-")) {
    throw new Error(`Missing value for ${flag}.`);
  }
  return val;
}

export function parseArgs(argv) {
  const opts = {
    dir: null,
    designMd: null,
    ignore: new Set(DEFAULT_IGNORE_DIRS),
    json: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--dir" || arg === "-d") {
      opts.dir = readRequiredFlagValue(argv, ++i, arg);
    } else if (arg === "--design-md") {
      opts.designMd = readRequiredFlagValue(argv, ++i, arg);
    } else if (arg === "--ignore" || arg === "-i") {
      opts.ignore.add(readRequiredFlagValue(argv, ++i, arg));
    } else if (arg === "--json") {
      opts.json = true;
    } else if (arg === "--help" || arg === "-h") {
      opts.help = true;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return opts;
}

export function scanSourceText(content, filePath) {
  if (IGNORE_FILE_DIRECTIVE_RE.test(content)) {
    return [];
  }

  const violations = [];
  const lines = content.split(/\r?\n/);
  let inBlockComment = false;

  for (let idx = 0; idx < lines.length; idx += 1) {
    let line = lines[idx];

    if (inBlockComment) {
      const closeIdx = line.indexOf("*/");
      if (closeIdx === -1) continue;
      line = line.slice(closeIdx + 2);
      inBlockComment = false;
    }

    // Strip inline /* ... */ segments and detect unclosed /* opening
    line = line.replace(/\/\*[\s\S]*?\*\//g, "");
    const openIdx = line.indexOf("/*");
    if (openIdx !== -1) {
      line = line.slice(0, openIdx);
      inBlockComment = true;
    }

    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("//") || IGNORE_LINE_DIRECTIVE_RE.test(lines[idx])) {
      continue;
    }

    for (const rule of RULES) {
      rule.regex.lastIndex = 0;
      let match;
      while ((match = rule.regex.exec(line)) !== null) {
        violations.push({
          file: filePath,
          line: idx + 1,
          ruleId: rule.id,
          value: match[0].trim(),
          message: rule.message,
          suggestion: rule.suggestion,
        });
      }
    }
  }

  return violations;
}

function collectFiles(dirPath, ignoreSet, out = []) {
  const entries = fs.readdirSync(dirPath, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      if (!ignoreSet.has(entry.name)) {
        collectFiles(full, ignoreSet, out);
      }
    } else if (entry.isFile()) {
      if (!SCAN_EXTENSIONS.has(path.extname(entry.name))) continue;
      if (SKIP_FILE_PATTERNS.some((re) => re.test(full))) continue;
      out.push(full);
    }
  }
  return out;
}

export function validateDirectory(dirPath, ignoreSet = DEFAULT_IGNORE_DIRS) {
  const resolved = path.resolve(dirPath);
  const files = collectFiles(resolved, ignoreSet);
  const violations = [];
  for (const file of files) {
    const content = fs.readFileSync(file, "utf8");
    violations.push(...scanSourceText(content, path.relative(resolved, file)));
  }
  return {
    scannedFiles: files.length,
    violations,
    passed: violations.length === 0,
  };
}

/* ------------------------------------------------------------------ */
/* DESIGN.md prose-literal lint (spec §3.5, v3.3.0)                    */
/* ------------------------------------------------------------------ */

const PROSE_LITERAL_RE =
  /(?<![&\w#])#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{4}|[0-9a-fA-F]{3})(?![0-9a-zA-Z_-])|\brgba?\([^()]*\)/gi;
const PROSE_IGNORE_LINE_RE = /<!--\s*tokens-ignore-line\s*-->/;
const FENCE_RE = /^\s{0,3}(`{3,}|~{3,})/;

/** Normalizes a color literal: opaque -> lowercase `#rrggbb`; translucent -> `rgba(r,g,b,a)` (a to 3 dp). */
export function normalizeColorLiteral(literal) {
  let s = String(literal).trim();
  if (/^#[0-9a-fA-F]{4}$/.test(s)) {
    s = `#${s.slice(1).split("").map((ch) => ch + ch).join("")}`;
  }
  let c;
  try {
    c = parseColor(s);
  } catch {
    return null;
  }
  return colorJsonKey(c);
}

function colorJsonKey(c) {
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

export function extractColorLiterals(text) {
  const out = [];
  PROSE_LITERAL_RE.lastIndex = 0;
  let m;
  while ((m = PROSE_LITERAL_RE.exec(text)) !== null) {
    const normalized = normalizeColorLiteral(m[0]);
    if (normalized) out.push({ raw: m[0], literal: normalized, index: m.index });
  }
  return out;
}

/** Indexes every token color value from colors, components and x-cf-* (incl. literals inside composite strings). */
export function buildTokenColorIndex(model) {
  const index = new Set();
  const addValue = (v) => {
    if (v && typeof v === "object" && !Array.isArray(v)) {
      if (typeof v.r === "number" && typeof v.g === "number" && typeof v.b === "number") {
        index.add(colorJsonKey(v));
        return;
      }
      for (const inner of Object.values(v)) addValue(inner);
    } else if (Array.isArray(v)) {
      for (const inner of v) addValue(inner);
    } else if (typeof v === "string") {
      for (const lit of extractColorLiterals(v)) index.add(lit.literal);
    }
  };
  addValue(model?.colors ?? {});
  addValue(model?.components ?? {});
  addValue(model?.extensions ?? {});
  return index;
}

function lineOffset(content, offset) {
  let line = 1;
  for (let i = 0; i < offset && i < content.length; i += 1) if (content.charCodeAt(i) === 10) line += 1;
  return line;
}

/**
 * Scans DESIGN.md section prose (inline code included, fenced code and YAML front matter excluded)
 * for color literals that do not match any token value. Returns UNTOKENIZED_PROSE_LITERAL findings.
 */
export function scanDesignMdProse(content, sections, tokenIndex) {
  const findings = [];
  let cursor = 0;
  for (const section of sections ?? []) {
    const body = String(section.content ?? "");
    const at = body ? content.indexOf(body, cursor) : -1;
    const startLine = at === -1 ? null : lineOffset(content, at);
    if (at !== -1) cursor = at + body.length;
    const lines = body.split(/\r?\n/);
    let i = 0;
    if (section.heading === "" && /^---\s*$/.test(lines[0] ?? "")) {
      i = 1;
      while (i < lines.length && !/^---\s*$/.test(lines[i])) i += 1;
      i += 1; // skip closing delimiter
    }
    let fence = null;
    for (; i < lines.length; i += 1) {
      const line = lines[i];
      const f = FENCE_RE.exec(line);
      if (f) {
        const marker = f[1][0];
        if (fence === null) fence = marker;
        else if (marker === fence) fence = null;
        continue;
      }
      if (fence !== null || PROSE_IGNORE_LINE_RE.test(line)) continue;
      for (const lit of extractColorLiterals(line)) {
        if (tokenIndex.has(lit.literal)) continue;
        findings.push({
          code: "UNTOKENIZED_PROSE_LITERAL",
          section: section.heading,
          literal: lit.literal,
          raw: lit.raw,
          line: startLine === null ? null : startLine + i,
        });
      }
    }
  }
  return findings;
}

/** Runs the prose lint on a DESIGN.md file through the adapter (in-process). */
export async function validateDesignMd(file, { cwd = process.cwd(), home, importer } = {}) {
  const { model, content } = await buildModel(file, { cwd, home, importer });
  const findings = scanDesignMdProse(content, model.sections, buildTokenColorIndex(model));
  return { file, findings, passed: findings.length === 0 };
}

async function main() {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (err) {
    console.error(`CONFIG_ERROR: ${err.message}`);
    process.exit(2);
  }

  if (opts.help) {
    console.log(
      "Usage: node validate-tokens.mjs --dir <srcDir> [--ignore <dir>] [--json]\n       node validate-tokens.mjs --design-md <DESIGN.md> [--dir <srcDir>] [--json]"
    );
    process.exit(0);
  }

  if (!opts.dir && !opts.designMd) {
    console.error("CONFIG_ERROR: --dir <srcDir> is required.");
    process.exit(2);
  }

  let report = null;
  if (opts.dir) {
    const targetDir = path.resolve(process.cwd(), opts.dir);
    if (!fs.existsSync(targetDir) || !fs.statSync(targetDir).isDirectory()) {
      console.error(`CONFIG_ERROR: Directory not found: ${targetDir}`);
      process.exit(2);
    }
    report = validateDirectory(targetDir, opts.ignore);
  }

  let designReport = null;
  if (opts.designMd) {
    try {
      designReport = await validateDesignMd(opts.designMd);
    } catch (err) {
      const code = err instanceof AdapterError ? err.code : "UPSTREAM_PARSE_ERROR";
      console.error(JSON.stringify({ code, message: err.message }));
      process.exit(err instanceof AdapterError ? err.exitCode : 1);
    }
  }

  const passed = (report ? report.passed : true) && (designReport ? designReport.passed : true);
  if (opts.json) {
    const out = report ? { ...report } : {};
    if (designReport) out.designMd = designReport;
    out.passed = passed;
    console.log(JSON.stringify(out, null, 2));
  } else {
    if (report) {
      if (report.passed) {
        console.log(`PASS: Scanned ${report.scannedFiles} files — 0 token violations.`);
      } else {
        console.error(
          `FAIL: Found ${report.violations.length} token violation(s) across ${report.scannedFiles} files:`
        );
        for (const v of report.violations) {
          console.error(`  - ${v.file}:${v.line} [${v.ruleId}] ${v.message} (${v.value})`);
        }
      }
    }
    if (designReport) {
      if (designReport.passed) {
        console.log(`PASS: ${designReport.file} — 0 untokenized prose color literals.`);
      } else {
        console.error(`FAIL: ${designReport.findings.length} UNTOKENIZED_PROSE_LITERAL finding(s) in ${designReport.file}:`);
        for (const f of designReport.findings) {
          console.error(`  - line ${f.line ?? "?"} [${f.section || "(prelude)"}] ${f.raw} -> ${f.literal}`);
        }
      }
    }
  }

  process.exit(passed ? 0 : 1);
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
