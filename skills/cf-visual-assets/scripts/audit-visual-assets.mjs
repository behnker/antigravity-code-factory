#!/usr/bin/env node
/**
 * Visual asset provenance, C2PA, approval, dimension, alt, license, and size budget
 * audit gate. Zero external dependencies (Node >= 18).
 */

import fs from "node:fs";
import path from "node:path";
import {
  DEFAULT_CAPABILITIES_PATH,
  EXIT_CONFIG,
  EXIT_FAIL,
  EXIT_PASS,
  MAX_IMAGE_BYTES,
  MAX_JSON_BYTES,
  confinePath,
  isDirectExecution,
  isPlainObject,
  loadCapabilities,
  readJsonBounded,
  sha256Hex,
  sortFindings,
} from "./brief-schema.mjs";
import { readImageInfo } from "./image-headers.mjs";

export const DEFAULT_MANIFEST_PATH = "design/assets/assets.manifest.json";
export const DEFAULT_SCAN_DIRS = ["public", "src/assets", "design/assets/out"];
export const MAX_SCAN_FILES = 5000;

const IGNORED_DIRS = new Set(["node_modules", ".next", "dist", ".git"]);
const IMAGE_EXTS = new Set([".png", ".jpg", ".jpeg", ".webp"]);
const VALUE_FLAGS = new Set(["root", "manifest", "scan", "capabilities"]);
const BOOL_FLAGS = new Set(["strict", "json"]);

class ConfigError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

function toPosixRel(realRoot, absPath) {
  return path.relative(realRoot, absPath).split(path.sep).join("/");
}

function parseAuditArgs(argv) {
  const opts = {
    root: process.cwd(),
    manifest: DEFAULT_MANIFEST_PATH,
    scan: DEFAULT_SCAN_DIRS,
    capabilities: undefined,
    strict: false,
    json: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith("--")) {
      throw new ConfigError("UNKNOWN_ARGUMENT", `Unexpected positional argument "${token}".`);
    }
    const key = token.slice(2);
    if (BOOL_FLAGS.has(key)) {
      opts[key] = true;
    } else if (VALUE_FLAGS.has(key)) {
      if (i + 1 >= argv.length) {
        throw new ConfigError("MISSING_FLAG_VALUE", `Flag "--${key}" requires a value.`);
      }
      i += 1;
      if (key === "scan") {
        opts.scan = argv[i]
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean);
      } else {
        opts[key] = argv[i];
      }
    } else {
      throw new ConfigError("UNKNOWN_FLAG", `Unknown flag "--${key}".`);
    }
  }

  return opts;
}

function scanImages(realRoot, scanDirs, maxScanFiles) {
  const discovered = new Set();
  const visitedDirs = new Set();

  function walk(dirAbs) {
    const realDir = confinePath(realRoot, dirAbs, { mustExist: true });
    if (visitedDirs.has(realDir)) return;
    visitedDirs.add(realDir);

    const entries = fs.readdirSync(realDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
    for (const dirent of entries) {
      if (IGNORED_DIRS.has(dirent.name)) continue;
      const fullPath = path.join(realDir, dirent.name);
      const confined = confinePath(realRoot, fullPath, { mustExist: true });
      const stat = fs.statSync(confined);

      if (stat.isDirectory()) {
        walk(confined);
      } else if (stat.isFile()) {
        const ext = path.extname(dirent.name).toLowerCase();
        if (IMAGE_EXTS.has(ext)) {
          const rel = toPosixRel(realRoot, confined);
          if (!discovered.has(rel)) {
            discovered.add(rel);
            if (discovered.size > maxScanFiles) {
              throw new ConfigError("SCAN_LIMIT", `Image scan exceeded limit of ${maxScanFiles} files.`);
            }
          }
        }
      }
    }
  }

  for (const dirArg of scanDirs) {
    const dirAbs = confinePath(realRoot, dirArg, { mustExist: false });
    if (fs.existsSync(dirAbs) && fs.statSync(dirAbs).isDirectory()) {
      walk(dirAbs);
    }
  }

  return [...discovered].sort();
}

function readImageBounded(fileAbs, maxImageBytes) {
  const stat = fs.statSync(fileAbs);
  if (stat.size > maxImageBytes) {
    throw new ConfigError("FILE_TOO_LARGE", `Image exceeds ${maxImageBytes} bytes: ${fileAbs}`);
  }
  return fs.readFileSync(fileAbs);
}

function auditEntry(entry, { realRoot, caps, humanLitSet, strict, maxImageBytes, findings }) {
  const id = String(entry.id ?? "unknown");
  const fileLabel = typeof entry.path === "string" ? entry.path : id;
  const push = (code, severity, ptr, message) => {
    findings.push({ code, severity, file: fileLabel, path: ptr, message });
  };

  // 1. Confine & check file existence
  const fileAbs = confinePath(realRoot, entry.path, { mustExist: false });
  if (!fs.existsSync(fileAbs)) {
    push("MANIFEST_FILE_MISSING", "error", `/assets/${id}/path`, `Manifest file does not exist: ${entry.path}`);
    return;
  }

  // 2. Read image bytes & headers
  const buf = readImageBounded(fileAbs, maxImageBytes);
  const currentSha256 = sha256Hex(buf);
  const currentBytes = buf.length;

  let info = null;
  try {
    info = readImageInfo(buf);
  } catch (err) {
    push("UNSUPPORTED_IMAGE_FORMAT", "error", `/assets/${id}/path`, err.message);
  }

  // 3. Hash check
  if (currentSha256 !== entry.sha256) {
    push(
      "HASH_MISMATCH",
      "error",
      `/assets/${id}/sha256`,
      `File sha256 changed since ingest (manifest=${entry.sha256}, current=${currentSha256}).`
    );
  }

  // 4. AI brief & C2PA checks
  let brief = null;
  const modelCap =
    typeof entry.model === "string" && Object.hasOwn(caps.models, entry.model) ? caps.models[entry.model] : null;

  if (entry.origin === "ai") {
    if (typeof entry.briefPath !== "string" || entry.briefPath.length === 0) {
      push("BRIEF_MISSING", "error", `/assets/${id}/briefPath`, `AI asset "${id}" is missing briefPath.`);
    } else {
      const briefAbs = confinePath(realRoot, entry.briefPath, { mustExist: false });
      if (!fs.existsSync(briefAbs)) {
        push("BRIEF_MISSING", "error", `/assets/${id}/briefPath`, `Brief file missing: ${entry.briefPath}`);
      } else {
        const briefStat = fs.statSync(briefAbs);
        if (briefStat.size > MAX_JSON_BYTES) {
          throw new ConfigError("FILE_TOO_LARGE", `Brief JSON exceeds ${MAX_JSON_BYTES} bytes: ${briefAbs}`);
        }
        const briefBuf = fs.readFileSync(briefAbs);
        if (sha256Hex(briefBuf) !== entry.briefSha256) {
          push("BRIEF_HASH_MISMATCH", "error", `/assets/${id}/briefSha256`, `Brief "${entry.briefPath}" changed after generation.`);
        }
        brief = readJsonBounded(briefAbs);
      }
    }

    if (modelCap && modelCap.c2paEmbedded === "unverified") {
      push(
        "C2PA_POLICY_UNVERIFIED",
        "error",
        `/assets/${id}/model`,
        `Model "${entry.model}" has c2paEmbedded: "unverified".`
      );
    } else if (info) {
      const requiresC2pa = (modelCap && modelCap.c2paEmbedded === true) || entry.c2pa?.atIngest === true;
      if (requiresC2pa && !info.c2pa.present) {
        push("C2PA_MISSING", "error", `/assets/${id}/c2pa`, `AI asset "${id}" is missing C2PA provenance metadata.`);
      }
    }
  }

  // 5. Human-Lit approval check
  const tags = Array.isArray(entry.tags) ? entry.tags : [];
  if (tags.some((t) => humanLitSet.has(t))) {
    if (!entry.approval || entry.approval.sha256AtApproval !== currentSha256) {
      push(
        "APPROVAL_REQUIRED",
        "error",
        `/assets/${id}/approval`,
        `Asset "${id}" has Human-Lit tags and requires valid human approval for its current sha256.`
      );
    }
  }

  // 6. Dimension checks (model table for AI originals + renderWidth/renderHeight ratio drift > 1%)
  if (info && brief) {
    let dimReported = false;
    if (entry.origin === "ai" && !entry.derivedFrom && modelCap) {
      const expected = modelCap.outputDimensions[brief.output?.aspectRatio]?.[brief.output?.imageSize];
      if (Array.isArray(expected) && (info.width !== expected[0] || info.height !== expected[1])) {
        push(
          "DIMENSION_MISMATCH",
          "error",
          `/assets/${id}/dimensions`,
          `Expected ${expected[0]}x${expected[1]} for ${entry.model} ${brief.output.aspectRatio} ${brief.output.imageSize}, got ${info.width}x${info.height}.`
        );
        dimReported = true;
      }
    }
    if (!dimReported && brief.usage?.renderWidth && brief.usage?.renderHeight) {
      const fileRatio = info.width / info.height;
      const renderRatio = brief.usage.renderWidth / brief.usage.renderHeight;
      const drift = Math.abs(fileRatio - renderRatio) / renderRatio;
      if (drift > 0.01) {
        push(
          "DIMENSION_MISMATCH",
          "error",
          `/assets/${id}/dimensions`,
          `Aspect ratio ${info.width}x${info.height} drifts from renderWidth/Height ${brief.usage.renderWidth}x${brief.usage.renderHeight} by ${(drift * 100).toFixed(2)}%.`
        );
      }
    }
  }

  // 7. Alt text checks
  if (entry.placement === "decorative") {
    if (typeof entry.alt === "string" && entry.alt.length > 0) {
      push("DECORATIVE_ALT_NOT_EMPTY", "error", `/assets/${id}/alt`, `Decorative asset "${id}" must have empty alt text.`);
    }
  } else if (typeof entry.alt !== "string" || entry.alt.trim().length === 0) {
    push("MISSING_ALT", "error", `/assets/${id}/alt`, `Non-decorative asset "${id}" requires non-empty alt text.`);
  }

  // 8. License / author checks
  if (entry.origin === "stock") {
    if (
      typeof entry.license !== "string" ||
      entry.license.trim().length === 0 ||
      typeof entry.sourceUrl !== "string" ||
      entry.sourceUrl.trim().length === 0
    ) {
      push("LICENSE_MISSING", "error", `/assets/${id}/license`, `Stock asset "${id}" requires license and sourceUrl.`);
    }
  } else if (entry.origin === "human") {
    if (typeof entry.author !== "string" || entry.author.trim().length === 0) {
      push("LICENSE_MISSING", "error", `/assets/${id}/author`, `Human-authored asset "${id}" requires author.`);
    }
  }

  // 9. Size budget check
  const budgetKB = caps.sizeBudgetsKB[entry.placement];
  if (typeof budgetKB === "number" && currentBytes > budgetKB * 1024) {
    push(
      "SIZE_BUDGET_EXCEEDED",
      strict ? "error" : "warning",
      `/assets/${id}/bytes`,
      `Asset "${id}" (${currentBytes} bytes) exceeds ${entry.placement} budget (${budgetKB} KB).`
    );
  }
}

export function auditVisualAssets(options = {}) {
  const {
    root = process.cwd(),
    manifest: manifestPath = DEFAULT_MANIFEST_PATH,
    scan = DEFAULT_SCAN_DIRS,
    capabilities: capArg = undefined,
    strict = false,
    maxScanFiles = MAX_SCAN_FILES,
    maxImageBytes = MAX_IMAGE_BYTES,
  } = options;

  const realRoot = fs.realpathSync(path.resolve(root));
  const manifestAbs = confinePath(realRoot, manifestPath, { mustExist: false });
  const caps =
    capArg === undefined
      ? loadCapabilities(DEFAULT_CAPABILITIES_PATH)
      : loadCapabilities(confinePath(realRoot, capArg, { mustExist: true }));

  const discoveredImages = scanImages(realRoot, scan, maxScanFiles);

  if (!fs.existsSync(manifestAbs)) {
    if (discoveredImages.length === 0) {
      return {
        exitCode: EXIT_PASS,
        result: {
          verdict: "PASS",
          code: "NO_ASSETS",
          counts: { assets: 0, errors: 0, warnings: 0 },
          findings: [],
        },
      };
    }
    const findings = sortFindings(
      discoveredImages.map((rel) => ({
        code: "UNMANIFESTED_ASSET",
        severity: "error",
        file: rel,
        path: "/",
        message: `Image "${rel}" found without an assets.manifest.json.`,
      }))
    );
    return {
      exitCode: EXIT_FAIL,
      result: {
        verdict: "FAIL",
        counts: { assets: 0, errors: findings.length, warnings: 0 },
        findings,
      },
    };
  }

  const manifest = readJsonBounded(manifestAbs);
  if (!isPlainObject(manifest) || manifest.version !== 1 || !Array.isArray(manifest.assets)) {
    throw new ConfigError("INVALID_MANIFEST", `Malformed manifest file: ${manifestAbs}`);
  }

  const findings = [];
  const manifestPaths = new Set(manifest.assets.map((a) => a?.path).filter((p) => typeof p === "string"));

  for (const rel of discoveredImages) {
    if (!manifestPaths.has(rel)) {
      findings.push({
        code: "UNMANIFESTED_ASSET",
        severity: "error",
        file: rel,
        path: "/",
        message: `Image "${rel}" is not recorded in assets.manifest.json.`,
      });
    }
  }

  const humanLitSet = new Set(caps.humanLitTags);
  for (const entry of manifest.assets) {
    auditEntry(entry, { realRoot, caps, humanLitSet, strict, maxImageBytes, findings });
  }

  const sorted = sortFindings(findings);
  const errors = sorted.filter((f) => f.severity === "error").length;
  const warnings = sorted.filter((f) => f.severity === "warning").length;
  const verdict = errors > 0 ? "FAIL" : "PASS";

  return {
    exitCode: verdict === "PASS" ? EXIT_PASS : EXIT_FAIL,
    result: {
      verdict,
      counts: { assets: manifest.assets.length, errors, warnings },
      findings: sorted,
    },
  };
}

export function runAuditCli(argv, limits = {}) {
  try {
    const opts = parseAuditArgs(argv);
    return auditVisualAssets({ ...opts, ...limits });
  } catch (err) {
    return {
      exitCode: EXIT_CONFIG,
      result: {
        verdict: "FAIL",
        code: err?.code || "CONFIG_ERROR",
        message: err instanceof Error ? err.message : String(err),
        counts: { assets: 0, errors: 1, warnings: 0 },
        findings: [],
      },
    };
  }
}

/* node:coverage disable */
if (isDirectExecution(process.argv[1], import.meta.url)) {
  const argv = process.argv.slice(2);
  const wantsJson = argv.includes("--json");
  const { exitCode, result } = runAuditCli(argv);
  if (wantsJson) {
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  } else if (exitCode === EXIT_CONFIG) {
    process.stderr.write(`[${result.code}] ${result.message}\n`);
  } else {
    process.stdout.write(
      `${result.verdict}: ${result.counts.assets} assets, ${result.counts.errors} errors, ${result.counts.warnings} warnings\n`
    );
    for (const f of result.findings) {
      process.stdout.write(`  [${f.severity}] ${f.code} (${f.file} ${f.path}): ${f.message}\n`);
    }
  }
  process.exit(exitCode);
}
/* node:coverage enable */
