#!/usr/bin/env node
/**
 * Deterministic ImageBrief -> Prompt + argv Composer (Zero Dependencies, Node >= 18).
 *
 * Lints the brief (errors only), composes a deterministic Nano Banana prompt,
 * optionally appends a design-token [Style] sentence via style-from-tokens.mjs,
 * optionally writes <out-dir>/<id>.prompt.txt, and prints { id, promptSha256, prompt, argv }
 * as JSON. NEVER executes argv and NEVER makes network calls.
 *
 * Usage:
 *   node brief-to-prompt.mjs --brief <file> [--tokens design/tokens.json] [--mode light|dark] [--out-dir <dir>] [--root <dir>] [--json]
 *
 * Exit codes: 0 PASS / 1 FAIL / 2 CONFIG_ERROR.
 */

import fs from "node:fs";
import path from "node:path";
import {
  EXIT_CONFIG,
  EXIT_FAIL,
  EXIT_PASS,
  confinePath,
  isDirectExecution,
  loadCapabilities,
  loadLintRules,
  readJsonBounded,
  sha256Hex,
} from "./brief-schema.mjs";
import { lintBriefObject } from "./lint-image-brief.mjs";
import { loadStyleFromTokensFile } from "./style-from-tokens.mjs";

const BCP47_NAMES = Object.freeze({
  ar: "Arabic",
  de: "German",
  "de-DE": "German (Germany)",
  en: "English",
  "en-GB": "English (UK)",
  "en-US": "English (US)",
  es: "Spanish",
  "es-ES": "Spanish (Spain)",
  "es-MX": "Spanish (Mexico)",
  fr: "French",
  "fr-CA": "French (Canada)",
  "fr-FR": "French (France)",
  hi: "Hindi",
  it: "Italian",
  "it-IT": "Italian (Italy)",
  ja: "Japanese",
  "ja-JP": "Japanese (Japan)",
  ko: "Korean",
  "ko-KR": "Korean (South Korea)",
  nl: "Dutch",
  pt: "Portuguese",
  "pt-BR": "Portuguese (Brazil)",
  "pt-PT": "Portuguese (Portugal)",
  sv: "Swedish",
  zh: "Chinese",
  "zh-CN": "Chinese (Simplified)",
  "zh-TW": "Chinese (Traditional)",
});

function makeCodedError(code, message, exitCode = EXIT_CONFIG) {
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
    brief: null,
    tokens: "design/tokens.json",
    tokensExplicit: false,
    mode: "light",
    outDir: null,
    root: process.cwd(),
    json: false,
    help: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--brief" || arg === "-b") {
      opts.brief = readRequiredFlagValue(argv, ++i, arg);
    } else if (arg === "--tokens" || arg === "-t") {
      opts.tokens = readRequiredFlagValue(argv, ++i, arg);
      opts.tokensExplicit = true;
    } else if (arg === "--mode" || arg === "-m") {
      opts.mode = readRequiredFlagValue(argv, ++i, arg);
    } else if (arg === "--out-dir" || arg === "-o") {
      opts.outDir = readRequiredFlagValue(argv, ++i, arg);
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

function asSentence(segment) {
  if (typeof segment !== "string") return null;
  const trimmed = segment.trim();
  if (trimmed.length === 0) return null;
  const withoutTrailingDots = trimmed.replace(/\.+$/, "");
  if (/[!?]$/.test(withoutTrailingDots)) return withoutTrailingDots;
  return `${withoutTrailingDots}.`;
}

function formatLocaleName(tag) {
  if (Object.hasOwn(BCP47_NAMES, tag)) return BCP47_NAMES[tag];
  return tag;
}

function buildIntentSegments(intent, { includeVerb = true } = {}) {
  const segments = [];
  if (includeVerb) {
    segments.push(`${intent.verb.trim()} ${intent.subject.trim()}`);
  } else {
    segments.push(`Visualize: ${intent.subject.trim()}`);
  }
  for (const field of ["action", "location", "composition", "style"]) {
    if (typeof intent[field] === "string" && intent[field].trim().length > 0) {
      segments.push(intent[field].trim());
    }
  }
  return segments;
}

function buildCreativeDirectionSegments(cd) {
  if (!cd) return [];
  const segments = [];
  if (cd.lighting) segments.push(`Lighting: ${cd.lighting.trim()}`);
  if (cd.camera) segments.push(`Camera: ${cd.camera.trim()}`);
  if (cd.lens) segments.push(`Lens: ${cd.lens.trim()}`);
  if (cd.colorGrade) segments.push(`Color grade: ${cd.colorGrade.trim()}`);
  if (Array.isArray(cd.materials) && cd.materials.length > 0) {
    segments.push(`Materials: ${cd.materials.map((m) => m.trim()).join(", ")}`);
  }
  return segments;
}

function buildTextSegments(textArr, localizeArr) {
  const segments = [];
  if (Array.isArray(textArr)) {
    for (const item of textArr) {
      const placementSuffix = item.placement ? `, ${item.placement.trim()}` : "";
      segments.push(`Render the text "${item.content.trim()}" in ${item.font.trim()}${placementSuffix}`);
    }
  }
  if (Array.isArray(localizeArr) && localizeArr.length > 0) {
    const names = localizeArr.map(formatLocaleName);
    segments.push(`Then translate the text into ${names.join(", ")}`);
  }
  return segments;
}

function buildReferenceSegments(refs) {
  if (!Array.isArray(refs) || refs.length === 0) return [];
  return refs.map((ref) => `Using ${ref.label.trim()} (${ref.role.trim()})`);
}

/**
 * Pure deterministic prompt + argv composer for a validated ImageBrief.
 */
export function composePrompt(brief, { tokenStyle = null } = {}) {
  const segments = [];

  if (brief.operation === "generate") {
    segments.push(...buildIntentSegments(brief.intent));
    segments.push(...buildCreativeDirectionSegments(brief.creativeDirection));
    segments.push(...buildTextSegments(brief.text, brief.localize));
  } else if (brief.operation === "reference-composite") {
    segments.push(...buildReferenceSegments(brief.references));
    segments.push(brief.relationship.trim());
    segments.push(...buildIntentSegments(brief.intent));
    segments.push(...buildCreativeDirectionSegments(brief.creativeDirection));
    segments.push(...buildTextSegments(brief.text, brief.localize));
  } else if (brief.operation === "edit") {
    const changes = brief.change.map((c) => c.trim().replace(/\.+$/, "")).join("; ");
    const preserves = brief.preserve.map((p) => p.trim().replace(/\.+$/, "")).join(", ");
    segments.push(`${brief.intent.verb.trim()}: ${changes}`);
    segments.push(`Keep exactly the same: ${preserves}`);
    segments.push(...buildReferenceSegments(brief.references));
    segments.push(...buildCreativeDirectionSegments(brief.creativeDirection));
    segments.push(...buildTextSegments(brief.text, brief.localize));
  } else if (brief.operation === "grounded") {
    segments.push(`Search: ${brief.grounding.search.trim()}`);
    segments.push(`Then ${brief.grounding.analysis.trim()}`);
    segments.push(...buildIntentSegments(brief.intent, { includeVerb: false }));
    segments.push(...buildCreativeDirectionSegments(brief.creativeDirection));
    segments.push(...buildTextSegments(brief.text, brief.localize));
  } else if (brief.operation === "typographic") {
    segments.push(...buildIntentSegments(brief.intent));
    segments.push(...buildCreativeDirectionSegments(brief.creativeDirection));
    segments.push(...buildTextSegments(brief.text, brief.localize));
  }

  if (brief.styleFromTokens && tokenStyle) {
    segments.push(tokenStyle);
  }

  const prompt = segments.map(asSentence).filter(Boolean).join(" ");
  const promptSha256 = sha256Hex(prompt);

  const argv = [
    "gemini-api",
    "image",
    "--stdin",
    "-m",
    brief.output.model,
    "--aspect-ratio",
    brief.output.aspectRatio,
    "--image-size",
    brief.output.imageSize,
  ];
  if (brief.baseImage) {
    argv.push("-i", brief.baseImage);
  }
  if (Array.isArray(brief.references)) {
    for (const ref of brief.references) {
      argv.push("-i", ref.path);
    }
  }
  argv.push("--out", brief.output.path, "-o", "json");

  return {
    id: brief.id,
    promptSha256,
    prompt,
    argv,
  };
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
      "Usage: node brief-to-prompt.mjs --brief <file.brief.json> [--tokens design/tokens.json] [--mode light|dark] [--out-dir <dir>] [--root <dir>] [--json]";
    return { exitCode: EXIT_PASS, stdout: usage, stderr: "", payload: null, json: false };
  }

  if (!opts.brief) {
    const msg = "--brief <file> is required.";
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
  const rootReal = fs.realpathSync(rootResolved);

  try {
    const briefAbs = confinePath(rootReal, opts.brief, { mustExist: true });
    if (!fs.statSync(briefAbs).isFile()) {
      throw makeCodedError("CONFIG_ERROR", `Brief path is not a file: ${opts.brief}`, EXIT_CONFIG);
    }
    const relBrief = path.relative(rootReal, briefAbs).split(path.sep).join("/");
    const briefObj = readJsonBounded(briefAbs);

    const caps = loadCapabilities();
    const rulesDoc = loadLintRules();
    const lintRes = lintBriefObject(briefObj, {
      caps,
      rulesDoc,
      rootDir: rootReal,
      checkRefs: true,
      file: relBrief,
      strict: false,
    });

    if (!lintRes.ok) {
      const errorFindings = lintRes.findings.filter((f) => f.severity === "error");
      const payload = {
        status: "FAIL",
        code: "BRIEF_LINT_FAILED",
        findings: errorFindings,
      };
      return {
        exitCode: EXIT_FAIL,
        stdout: opts.json ? JSON.stringify(payload, null, 2) : "",
        stderr: `FAIL: Brief has ${errorFindings.length} error(s): ${errorFindings.map((f) => f.code).join(", ")}`,
        payload,
        json: opts.json,
      };
    }

    let tokenStyle = null;
    if (briefObj.styleFromTokens === true) {
      const styleRes = loadStyleFromTokensFile(opts.tokens, { rootDir: rootReal, mode: opts.mode });
      tokenStyle = styleRes.sentence;
    }

    const result = composePrompt(briefObj, { tokenStyle });

    if (opts.outDir) {
      const outDirAbs = confinePath(rootReal, opts.outDir, { mustExist: false });
      fs.mkdirSync(outDirAbs, { recursive: true });
      const outFileAbs = confinePath(rootReal, path.join(outDirAbs, `${result.id}.prompt.txt`), { mustExist: false });
      fs.writeFileSync(outFileAbs, `${result.prompt}\n`, "utf8");
    }

    return {
      exitCode: EXIT_PASS,
      stdout: JSON.stringify(result, null, 2),
      stderr: "",
      payload: result,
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
