#!/usr/bin/env node
/**
 * Design Tokens -> ImageBrief [Style] Bridge (Zero Dependencies, Node >= 18).
 *
 * Reads semantic.{background,primary,accent,foreground} (with dark.semantic.*
 * override in --mode dark) and optional component.imagery.{mood,materials,lighting}
 * from design/tokens.json, resolving aliases via cf-design-tokens' resolver.
 *
 * Usage:
 *   node style-from-tokens.mjs --tokens design/tokens.json [--mode light|dark] [--root <dir>] [--json]
 *
 * Exit codes: 0 PASS / 1 FAIL (NO_STYLE_TOKENS) / 2 CONFIG_ERROR.
 */

import fs from "node:fs";
import path from "node:path";
import { resolveTokenValue } from "../../cf-design-tokens/scripts/generate-tokens.mjs";
import {
  EXIT_CONFIG,
  EXIT_FAIL,
  EXIT_PASS,
  confinePath,
  isDirectExecution,
  isPlainObject,
  readJsonBounded,
} from "./brief-schema.mjs";

const SEMANTIC_KEYS = ["background", "primary", "accent", "foreground"];
const IMAGERY_KEYS = ["mood", "materials", "lighting"];
const MAX_SENTENCE_CHARS = 300;

function makeCodedError(code, message, exitCode = EXIT_FAIL) {
  const err = new Error(message);
  err.code = code;
  err.exitCode = exitCode;
  return err;
}

function readRequiredFlagValue(argv, index, flag) {
  const val = argv[index];
  if (val === undefined || val === "" || val.startsWith("-")) {
    throw makeCodedError("CONFIG_ERROR", `Missing value for ${flag}.`, EXIT_CONFIG);
  }
  return val;
}

export function parseArgs(argv) {
  const opts = {
    tokens: null,
    mode: "light",
    root: process.cwd(),
    json: false,
    help: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--tokens" || arg === "-t") {
      opts.tokens = readRequiredFlagValue(argv, ++i, arg);
    } else if (arg === "--mode" || arg === "-m") {
      opts.mode = readRequiredFlagValue(argv, ++i, arg);
    } else if (arg === "--root" || arg === "-r") {
      opts.root = readRequiredFlagValue(argv, ++i, arg);
    } else if (arg === "--json") {
      opts.json = true;
    } else if (arg === "--help" || arg === "-h") {
      opts.help = true;
    } else {
      throw makeCodedError("CONFIG_ERROR", `Unknown argument: ${arg}`, EXIT_CONFIG);
    }
  }
  if (!["light", "dark"].includes(opts.mode)) {
    throw makeCodedError("CONFIG_ERROR", `Invalid --mode "${opts.mode}". Expected "light" or "dark".`, EXIT_CONFIG);
  }
  return opts;
}

function extractNodeValue(node, rootTokens) {
  if (node === undefined || node === null) return null;
  if (typeof node === "string") {
    const resolved = resolveTokenValue(node, rootTokens).trim();
    return resolved.length > 0 ? resolved : null;
  }
  if (Array.isArray(node)) {
    const parts = node
      .filter((item) => typeof item === "string")
      .map((item) => resolveTokenValue(item, rootTokens).trim())
      .filter(Boolean);
    return parts.length > 0 ? parts.join(", ") : null;
  }
  if (isPlainObject(node) && Object.hasOwn(node, "$value")) {
    return extractNodeValue(node.$value, rootTokens);
  }
  return null;
}

function lookupSemanticColor(tokens, key, mode) {
  const candidates = [];
  if (mode === "dark") {
    candidates.push(tokens.dark?.semantic?.color?.[key]);
    candidates.push(tokens.dark?.semantic?.[key]);
  }
  candidates.push(tokens.semantic?.color?.[key]);
  candidates.push(tokens.semantic?.[key]);

  for (const node of candidates) {
    const val = extractNodeValue(node, tokens);
    if (val !== null) return val;
  }
  return null;
}

function truncateSegment(text, maxChars) {
  if (text.length <= maxChars) return text;
  const slice = text.slice(0, maxChars);
  const lastSpace = slice.lastIndexOf(" ");
  if (lastSpace > 0) return slice.slice(0, lastSpace).trimEnd();
  return slice.trimEnd();
}

function cleanTrailingPunctuation(text) {
  return text.replace(/[.!?;,\s]+$/, "");
}

/**
 * Builds a single deterministic style sentence (<= maxChars) from design tokens.
 */
export function buildStyleFromTokens(tokens, { mode = "light", maxChars = MAX_SENTENCE_CHARS } = {}) {
  if (!isPlainObject(tokens)) {
    throw makeCodedError("CONFIG_ERROR", "Tokens document must be a JSON object.", EXIT_CONFIG);
  }

  const colors = {};
  const colorSegments = [];
  for (const key of SEMANTIC_KEYS) {
    const val = lookupSemanticColor(tokens, key, mode);
    if (val !== null) {
      colors[key] = val;
      colorSegments.push(`${key} ${val}`);
    }
  }

  const imagery = {};
  const imagerySegments = [];
  const imageryGroup = isPlainObject(tokens.component?.imagery) ? tokens.component.imagery : null;
  if (imageryGroup) {
    for (const key of IMAGERY_KEYS) {
      const val = extractNodeValue(imageryGroup[key], tokens);
      if (val !== null) {
        imagery[key] = val;
        imagerySegments.push(`${key}: ${cleanTrailingPunctuation(val)}`);
      }
    }
  }

  if (colorSegments.length === 0 && imagerySegments.length === 0) {
    throw makeCodedError(
      "NO_STYLE_TOKENS",
      "No usable semantic color (background, primary, accent, foreground) or component.imagery tokens found.",
      EXIT_FAIL
    );
  }

  const bodyBudget = maxChars - 1; // reserve 1 char for trailing period
  let body = "";

  if (colorSegments.length > 0) {
    const prefix = "Color palette anchored on ";
    const includedColors = [];
    for (const seg of colorSegments) {
      const next = `${prefix}${[...includedColors, seg].join(", ")}`;
      if (next.length <= bodyBudget) {
        includedColors.push(seg);
      } else {
        break;
      }
    }
    if (includedColors.length > 0) {
      body = `${prefix}${includedColors.join(", ")}`;
    } else {
      body = truncateSegment(`${prefix}${colorSegments[0]}`, bodyBudget);
    }

    for (const seg of imagerySegments) {
      const candidate = `${body}; ${seg}`;
      if (candidate.length <= bodyBudget) {
        body = candidate;
      } else {
        break;
      }
    }
  } else {
    // No semantic colors present; emit imagery direction cleanly
    const includedImagery = [];
    for (const seg of imagerySegments) {
      const next = [...includedImagery, seg].join("; ");
      const formatted = next.charAt(0).toUpperCase() + next.slice(1);
      if (formatted.length <= bodyBudget) {
        includedImagery.push(seg);
      } else {
        break;
      }
    }
    if (includedImagery.length > 0) {
      const joined = includedImagery.join("; ");
      body = joined.charAt(0).toUpperCase() + joined.slice(1);
    } else {
      const first = imagerySegments[0];
      body = truncateSegment(first.charAt(0).toUpperCase() + first.slice(1), bodyBudget);
    }
  }

  const sentence = `${cleanTrailingPunctuation(body)}.`;
  return { sentence, mode, colors, imagery };
}

export function loadStyleFromTokensFile(tokensPath, { rootDir = process.cwd(), mode = "light" } = {}) {
  let resolved;
  try {
    resolved = confinePath(rootDir, tokensPath, { mustExist: true });
  } catch (err) {
    if (err.code === "FILE_NOT_FOUND") {
      throw makeCodedError("TOKENS_NOT_FOUND", `Tokens file not found: ${tokensPath}`, EXIT_CONFIG);
    }
    throw makeCodedError(err.code ?? "CONFIG_ERROR", err.message, EXIT_CONFIG);
  }

  if (!fs.statSync(resolved).isFile()) {
    throw makeCodedError("TOKENS_NOT_FOUND", `Tokens path is not a file: ${tokensPath}`, EXIT_CONFIG);
  }

  let parsed;
  try {
    parsed = readJsonBounded(resolved);
  } catch (err) {
    throw makeCodedError(err.code ?? "CONFIG_ERROR", err.message, EXIT_CONFIG);
  }

  try {
    return buildStyleFromTokens(parsed, { mode });
  } catch (err) {
    if (err.code === "NO_STYLE_TOKENS") throw err;
    throw makeCodedError(err.code ?? "CONFIG_ERROR", err.message, err.exitCode ?? EXIT_CONFIG);
  }
}

export function runCli(argv = process.argv.slice(2)) {
  let opts;
  try {
    opts = parseArgs(argv);
  } catch (err) {
    return {
      exitCode: EXIT_CONFIG,
      stdout: "",
      stderr: `CONFIG_ERROR: ${err.message}`,
      payload: { status: "CONFIG_ERROR", code: err.code ?? "CONFIG_ERROR", message: err.message },
      json: argv.includes("--json"),
    };
  }

  if (opts.help) {
    const usage =
      "Usage: node style-from-tokens.mjs --tokens <design/tokens.json> [--mode light|dark] [--root <dir>] [--json]";
    return { exitCode: EXIT_PASS, stdout: usage, stderr: "", payload: null, json: false };
  }

  if (!opts.tokens) {
    const msg = "--tokens <path> is required.";
    return {
      exitCode: EXIT_CONFIG,
      stdout: "",
      stderr: `CONFIG_ERROR: ${msg}`,
      payload: { status: "CONFIG_ERROR", code: "CONFIG_ERROR", message: msg },
      json: opts.json,
    };
  }

  const rootResolved = path.resolve(opts.root);
  if (!fs.existsSync(rootResolved) || !fs.statSync(rootResolved).isDirectory()) {
    const msg = `Root directory not found: ${opts.root}`;
    return {
      exitCode: EXIT_CONFIG,
      stdout: "",
      stderr: `CONFIG_ERROR: ${msg}`,
      payload: { status: "CONFIG_ERROR", code: "CONFIG_ERROR", message: msg },
      json: opts.json,
    };
  }

  try {
    const result = loadStyleFromTokensFile(opts.tokens, { rootDir: rootResolved, mode: opts.mode });
    const payload = {
      status: "PASS",
      mode: result.mode,
      sentence: result.sentence,
      colors: result.colors,
      imagery: result.imagery,
    };
    return {
      exitCode: EXIT_PASS,
      stdout: opts.json ? JSON.stringify(payload, null, 2) : result.sentence,
      stderr: "",
      payload,
      json: opts.json,
    };
  } catch (err) {
    const code = err.code ?? "CONFIG_ERROR";
    const exitCode = err.exitCode ?? EXIT_CONFIG;
    const status = exitCode === EXIT_FAIL ? "FAIL" : "CONFIG_ERROR";
    const payload = { status, code, message: err.message };
    return {
      exitCode,
      stdout: opts.json ? JSON.stringify(payload, null, 2) : "",
      stderr: `${code}: ${err.message}`,
      payload,
      json: opts.json,
    };
  }
}

if (isDirectExecution(process.argv[1], import.meta.url)) {
  const res = runCli(process.argv.slice(2));
  if (res.stdout) console.log(res.stdout);
  if (res.stderr && !res.json) console.error(res.stderr);
  process.exit(res.exitCode);
}
