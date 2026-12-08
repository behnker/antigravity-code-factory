#!/usr/bin/env node
/**
 * ImageBrief Linter (Zero Dependencies, Node >= 18).
 *
 * Validates ImageBrief JSON files against brief-schema.mjs, model-capabilities.json,
 * reference file existence inside --root, and Nano Banana text/style rules from
 * resources/brief-lint-rules.json.
 *
 * Usage:
 *   node lint-image-brief.mjs --brief <file.brief.json> [--brief ...] [--capabilities <json>] [--strict] [--root <dir>] [--json]
 *   node lint-image-brief.mjs --dir <dir> [--capabilities <json>] [--strict] [--root <dir>] [--json]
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
  isPlainObject,
  isValidRelPath,
  loadCapabilities,
  loadLintRules,
  readJsonBounded,
  sortFindings,
  validateBrief,
} from "./brief-schema.mjs";

const INTENT_TEXT_FIELDS = ["verb", "subject", "action", "location", "composition", "style"];
const CREATIVE_TEXT_FIELDS = ["lighting", "camera", "lens", "colorGrade"];
const IGNORED_DIRS = new Set(["node_modules", ".git", ".next", "dist"]);

function makeCodedError(code, message) {
  const err = new Error(message);
  err.code = code;
  return err;
}

function readRequiredFlagValue(argv, index, flag) {
  const val = argv[index];
  if (val === undefined || val === "" || val.startsWith("-")) {
    throw makeCodedError("CONFIG_ERROR", `Missing value for ${flag}.`);
  }
  return val;
}

export function parseArgs(argv) {
  const opts = {
    briefs: [],
    dir: null,
    capabilities: null,
    strict: false,
    root: process.cwd(),
    json: false,
    help: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--brief" || arg === "-b") {
      opts.briefs.push(readRequiredFlagValue(argv, ++i, arg));
    } else if (arg === "--dir" || arg === "-d") {
      opts.dir = readRequiredFlagValue(argv, ++i, arg);
    } else if (arg === "--capabilities" || arg === "-c") {
      opts.capabilities = readRequiredFlagValue(argv, ++i, arg);
    } else if (arg === "--root" || arg === "-r") {
      opts.root = readRequiredFlagValue(argv, ++i, arg);
    } else if (arg === "--strict") {
      opts.strict = true;
    } else if (arg === "--json") {
      opts.json = true;
    } else if (arg === "--help" || arg === "-h") {
      opts.help = true;
    } else {
      throw makeCodedError("CONFIG_ERROR", `Unknown argument: ${arg}`);
    }
  }
  return opts;
}

function compileRules(rulesDoc) {
  return rulesDoc.rules.map((rule) => ({
    ...rule,
    regex: rule.kind === "regex" ? new RegExp(rule.pattern, rule.flags) : null,
  }));
}

function isTagSoup(text, minSegments, maxMeanWords) {
  const segments = text
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (segments.length < minSegments) return false;
  let totalWords = 0;
  for (const seg of segments) {
    totalWords += seg.split(/\s+/).filter(Boolean).length;
  }
  return totalWords / segments.length <= maxMeanWords;
}

/**
 * Applies the Nano Banana text lint rules from brief-lint-rules.json to free text.
 * Shared contract with Academy micro-lab-engine.ts (verified via brief-lint-golden.json).
 */
export function lintFreeText(text, rulesDoc = loadLintRules()) {
  if (typeof text !== "string" || text.trim().length === 0) return [];
  const compiled = compileRules(rulesDoc);
  const leadVerbSet = new Set(rulesDoc.leadVerbs.map((v) => v.toLowerCase()));
  const findings = [];

  for (const rule of compiled) {
    if (rule.kind === "regex" && rule.regex.test(text)) {
      findings.push({
        code: rule.id,
        severity: rule.severity,
        path: "/",
        message: rule.message,
      });
    } else if (rule.kind === "lead-verb") {
      const m = /^\s*([A-Za-z]+)/.exec(text);
      const firstWord = m ? m[1].toLowerCase() : "";
      if (!leadVerbSet.has(firstWord)) {
        findings.push({
          code: rule.id,
          severity: rule.severity,
          path: "/",
          message: rule.message,
        });
      }
    } else if (rule.kind === "tag-soup") {
      if (isTagSoup(text, rule.minSegments, rule.maxMeanWords)) {
        findings.push({
          code: rule.id,
          severity: rule.severity,
          path: "/",
          message: rule.message,
        });
      }
    }
  }

  return sortFindings(findings);
}

function collectScannableFields(brief) {
  const fields = [];
  if (isPlainObject(brief.intent)) {
    for (const key of INTENT_TEXT_FIELDS) {
      if (typeof brief.intent[key] === "string" && brief.intent[key].trim().length > 0) {
        fields.push([`/intent/${key}`, brief.intent[key]]);
      }
    }
  }
  if (isPlainObject(brief.creativeDirection)) {
    for (const key of CREATIVE_TEXT_FIELDS) {
      if (typeof brief.creativeDirection[key] === "string" && brief.creativeDirection[key].trim().length > 0) {
        fields.push([`/creativeDirection/${key}`, brief.creativeDirection[key]]);
      }
    }
    if (Array.isArray(brief.creativeDirection.materials)) {
      for (let i = 0; i < brief.creativeDirection.materials.length; i += 1) {
        const mat = brief.creativeDirection.materials[i];
        if (typeof mat === "string" && mat.trim().length > 0) {
          fields.push([`/creativeDirection/materials/${i}`, mat]);
        }
      }
    }
  }
  return fields;
}

function checkReferencePath(relPath, pointer, rootDir, findings) {
  if (typeof relPath !== "string" || !isValidRelPath(relPath)) return;
  try {
    confinePath(rootDir, relPath, { mustExist: true });
  } catch (err) {
    if (err.code === "FILE_NOT_FOUND") {
      findings.push({
        code: "REFERENCE_NOT_FOUND",
        severity: "error",
        path: pointer,
        message: `Referenced file not found inside root: ${relPath}`,
      });
      return;
    }
    throw err;
  }
}

/**
 * Lints a parsed ImageBrief object: schema/capability validation, reference existence,
 * and Nano Banana text/style rules.
 */
export function lintBriefObject(
  brief,
  {
    caps = loadCapabilities(),
    rulesDoc = loadLintRules(),
    rootDir = process.cwd(),
    checkRefs = true,
    file = undefined,
    strict = false,
  } = {}
) {
  const { errors: schemaErrors } = validateBrief(brief, caps);
  const findings = [...schemaErrors];

  if (isPlainObject(brief)) {
    if (checkRefs) {
      checkReferencePath(brief.baseImage, "/baseImage", rootDir, findings);
      if (Array.isArray(brief.references)) {
        for (let i = 0; i < brief.references.length; i += 1) {
          const ref = brief.references[i];
          if (isPlainObject(ref)) {
            checkReferencePath(ref.path, `/references/${i}/path`, rootDir, findings);
          }
        }
      }
    }

    const compiled = compileRules(rulesDoc);
    const leadVerbs = Array.isArray(caps.leadVerbs) && caps.leadVerbs.length > 0 ? caps.leadVerbs : rulesDoc.leadVerbs;
    const leadVerbSet = new Set(leadVerbs.map((v) => v.toLowerCase()));

    const leadVerbRule = compiled.find((r) => r.kind === "lead-verb");
    if (leadVerbRule && isPlainObject(brief.intent) && typeof brief.intent.verb === "string" && brief.intent.verb.trim().length > 0) {
      if (!leadVerbSet.has(brief.intent.verb.trim().toLowerCase())) {
        findings.push({
          code: leadVerbRule.id,
          severity: leadVerbRule.severity,
          path: "/intent/verb",
          message: leadVerbRule.message,
        });
      }
    }

    const fields = collectScannableFields(brief);
    for (const [pointer, text] of fields) {
      for (const rule of compiled) {
        if (rule.kind === "regex" && rule.regex.test(text)) {
          findings.push({
            code: rule.id,
            severity: rule.severity,
            path: pointer,
            message: rule.message,
          });
        } else if (rule.kind === "tag-soup" && isTagSoup(text, rule.minSegments, rule.maxMeanWords)) {
          findings.push({
            code: rule.id,
            severity: rule.severity,
            path: pointer,
            message: rule.message,
          });
        }
      }
    }
  }

  const normalized = findings.map((f) => {
    const entry = {
      ...f,
      severity: strict && f.severity === "warning" ? "error" : f.severity,
    };
    if (file !== undefined) entry.file = file;
    return entry;
  });

  const sorted = sortFindings(normalized);
  const errorCount = sorted.filter((f) => f.severity === "error").length;
  const warningCount = sorted.length - errorCount;

  return {
    ok: errorCount === 0,
    findings: sorted,
    counts: { errors: errorCount, warnings: warningCount },
  };
}

function collectBriefFilesInDir(dirAbs, rootReal) {
  const collected = [];
  function walk(current) {
    const entries = fs.readdirSync(current, { withFileTypes: true });
    for (const entry of entries) {
      if (IGNORED_DIRS.has(entry.name)) continue;
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.isFile() && entry.name.endsWith(".brief.json")) {
        collected.push(confinePath(rootReal, full, { mustExist: true }));
      }
    }
  }
  walk(dirAbs);
  return collected.sort();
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
      payload: { status: "CONFIG_ERROR", code: err.code, message: err.message },
      json: argv.includes("--json"),
    };
  }

  if (opts.help) {
    const usage =
      "Usage: node lint-image-brief.mjs (--brief <file> [--brief ...] | --dir <dir>) [--capabilities <json>] [--strict] [--root <dir>] [--json]";
    return { exitCode: EXIT_PASS, stdout: usage, stderr: "", payload: null, json: false };
  }

  if (opts.briefs.length === 0 && !opts.dir) {
    const msg = "Specify at least one --brief <file> or --dir <dir>.";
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
    const caps = opts.capabilities
      ? loadCapabilities(confinePath(rootReal, opts.capabilities, { mustExist: true }))
      : loadCapabilities();
    const rulesDoc = loadLintRules();

    const targetFiles = [];
    for (const briefArg of opts.briefs) {
      const resolved = confinePath(rootReal, briefArg, { mustExist: true });
      if (!fs.statSync(resolved).isFile()) {
        throw makeCodedError("CONFIG_ERROR", `Brief path is not a file: ${briefArg}`);
      }
      targetFiles.push(resolved);
    }
    if (opts.dir) {
      const dirAbs = confinePath(rootReal, opts.dir, { mustExist: true });
      if (!fs.statSync(dirAbs).isDirectory()) {
        throw makeCodedError("CONFIG_ERROR", `--dir path is not a directory: ${opts.dir}`);
      }
      targetFiles.push(...collectBriefFilesInDir(dirAbs, rootReal));
    }

    const uniqueFiles = [...new Set(targetFiles)].sort();
    const allFindings = [];
    for (const fileAbs of uniqueFiles) {
      const relFile = path.relative(rootReal, fileAbs).split(path.sep).join("/");
      const briefObj = readJsonBounded(fileAbs);
      const res = lintBriefObject(briefObj, {
        caps,
        rulesDoc,
        rootDir: rootReal,
        checkRefs: true,
        file: relFile,
        strict: opts.strict,
      });
      allFindings.push(...res.findings);
    }

    const sorted = sortFindings(allFindings);
    const errors = sorted.filter((f) => f.severity === "error").length;
    const warnings = sorted.length - errors;
    const verdict = errors === 0 ? "PASS" : "FAIL";
    const payload = {
      verdict,
      strict: opts.strict,
      counts: { files: uniqueFiles.length, errors, warnings },
      findings: sorted,
    };

    let stdout;
    if (opts.json) {
      stdout = JSON.stringify(payload, null, 2);
    } else if (sorted.length === 0) {
      stdout = `PASS: Checked ${uniqueFiles.length} brief(s) with 0 errors and 0 warnings.`;
    } else {
      const lines = sorted.map((f) => `[${f.severity.toUpperCase()}] ${f.file}:${f.path} ${f.code} — ${f.message}`);
      lines.push(`${verdict}: Checked ${uniqueFiles.length} brief(s) (${errors} error(s), ${warnings} warning(s)).`);
      stdout = lines.join("\n");
    }

    return {
      exitCode: errors === 0 ? EXIT_PASS : EXIT_FAIL,
      stdout,
      stderr: "",
      payload,
      json: opts.json,
    };
  } catch (err) {
    const code = err.code ?? "CONFIG_ERROR";
    const payload = { status: "CONFIG_ERROR", code, message: err.message };
    return {
      exitCode: EXIT_CONFIG,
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
