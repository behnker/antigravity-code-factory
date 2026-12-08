/**
 * Shared ImageBrief runtime validator, capability loader, and canonical helpers
 * for skills/cf-visual-assets (Zero Dependencies, Node >= 18).
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const MAX_JSON_BYTES = 256 * 1024;
export const MAX_IMAGE_BYTES = 50 * 1024 * 1024;
export const EXIT_PASS = 0;
export const EXIT_FAIL = 1;
export const EXIT_CONFIG = 2;

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_CAPABILITIES_PATH = path.resolve(__dirname, "..", "resources", "model-capabilities.json");
export const DEFAULT_LINT_RULES_PATH = path.resolve(__dirname, "..", "resources", "brief-lint-rules.json");

const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const BRIEF_ID_RE = /^[a-z0-9-]{3,64}$/;
const BCP47_RE = /^[a-z]{2,3}(-[A-Z]{2})?$/;
const OPERATIONS = new Set(["generate", "reference-composite", "edit", "grounded", "typographic"]);
const MIME_TYPES = new Set(["image/png", "image/jpeg", "image/webp"]);
const PLACEMENTS = new Set(["hero", "inline", "og", "marketing", "decorative"]);
const TAGS = new Set(["real-person", "logo-trademark", "grounded-claim", "localized-copy", "hero"]);

export function isPlainObject(val) {
  return val !== null && typeof val === "object" && !Array.isArray(val);
}

export function sha256Hex(bufOrString) {
  return crypto.createHash("sha256").update(bufOrString).digest("hex");
}

function sortDeep(val) {
  if (Array.isArray(val)) return val.map(sortDeep);
  if (!isPlainObject(val)) return val;
  const out = {};
  for (const key of Object.keys(val).sort()) {
    out[key] = sortDeep(val[key]);
  }
  return out;
}

export function canonicalJson(obj) {
  return `${JSON.stringify(sortDeep(obj), null, 2)}\n`;
}

export function sortFindings(findings) {
  return [...findings].sort((a, b) => {
    const fileCmp = (a.file ?? "").localeCompare(b.file ?? "");
    if (fileCmp !== 0) return fileCmp;
    const pathCmp = (a.path ?? "").localeCompare(b.path ?? "");
    if (pathCmp !== 0) return pathCmp;
    const codeCmp = (a.code ?? "").localeCompare(b.code ?? "");
    if (codeCmp !== 0) return codeCmp;
    return (a.message ?? "").localeCompare(b.message ?? "");
  });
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

function makeCodedError(code, message) {
  const err = new Error(message);
  err.code = code;
  return err;
}

/**
 * Confines targetPath to reside within rootDir after symlink resolution.
 * Walks up to the nearest existing ancestor when mustExist is false so
 * dangling symlinks cannot escape rootDir.
 */
export function confinePath(rootDir, targetPath, { mustExist = true } = {}) {
  if (typeof targetPath !== "string" || !targetPath || targetPath.includes("\0")) {
    throw makeCodedError("PATH_OUTSIDE_ROOT", `Invalid path argument: ${String(targetPath)}`);
  }
  const realRoot = fs.realpathSync(path.resolve(rootDir));
  const candidate = path.isAbsolute(targetPath)
    ? path.resolve(targetPath)
    : path.resolve(realRoot, targetPath);

  let resolved;
  if (mustExist) {
    if (!fs.existsSync(candidate)) {
      throw makeCodedError("FILE_NOT_FOUND", `Path does not exist: ${targetPath}`);
    }
    resolved = fs.realpathSync(candidate);
  } else {
    let probe = candidate;
    const tail = [];
    while (true) {
      let lstat = null;
      try {
        lstat = fs.lstatSync(probe);
      } catch {
        lstat = null;
      }
      if (lstat) {
        if (lstat.isSymbolicLink() && !fs.existsSync(probe)) {
          throw makeCodedError("PATH_OUTSIDE_ROOT", `Dangling symlink rejected: ${targetPath}`);
        }
        resolved = path.join(fs.realpathSync(probe), ...tail.reverse());
        break;
      }
      const parent = path.dirname(probe);
      if (parent === probe) {
        resolved = candidate;
        break;
      }
      tail.push(path.basename(probe));
      probe = parent;
    }
  }

  const rel = path.relative(realRoot, resolved);
  if (rel.startsWith("..") || path.isAbsolute(rel)) {
    throw makeCodedError("PATH_OUTSIDE_ROOT", `Path escapes root "${realRoot}": ${targetPath}`);
  }
  return resolved;
}

function assertNoForbiddenKeys(val, pointer = "") {
  if (Array.isArray(val)) {
    for (let i = 0; i < val.length; i += 1) {
      assertNoForbiddenKeys(val[i], `${pointer}/${i}`);
    }
    return;
  }
  if (!isPlainObject(val)) return;
  for (const key of Object.keys(val)) {
    if (FORBIDDEN_KEYS.has(key)) {
      throw makeCodedError("INVALID_JSON", `Forbidden key "${key}" at ${pointer || "/"}.`);
    }
    assertNoForbiddenKeys(val[key], `${pointer}/${key}`);
  }
}

export function readJsonBounded(filePath, maxBytes = MAX_JSON_BYTES) {
  const stat = fs.statSync(filePath);
  if (stat.size > maxBytes) {
    throw makeCodedError("FILE_TOO_LARGE", `JSON file exceeds ${maxBytes} bytes: ${filePath}`);
  }
  const raw = fs.readFileSync(filePath, "utf8");
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    throw makeCodedError("INVALID_JSON", `Invalid JSON in ${filePath}: ${err.message}`);
  }
  assertNoForbiddenKeys(parsed);
  return parsed;
}

export function isValidRelPath(val) {
  if (typeof val !== "string" || val.length === 0 || val.length > 260) return false;
  if (val.includes("\0") || val.includes("\\") || val.startsWith("/")) return false;
  const parts = val.split("/");
  return !parts.some((p) => p === ".." || p === "");
}

export function loadCapabilities(capPath = DEFAULT_CAPABILITIES_PATH) {
  const caps = readJsonBounded(capPath);
  if (!isPlainObject(caps) || caps.version !== 1 || !isPlainObject(caps.models)) {
    throw makeCodedError("INVALID_CAPABILITIES", `Invalid capabilities file: ${capPath}`);
  }
  if (!Array.isArray(caps.leadVerbs) || !Array.isArray(caps.humanLitTags) || !isPlainObject(caps.sizeBudgetsKB)) {
    throw makeCodedError("INVALID_CAPABILITIES", `Missing top-level capability tables in ${capPath}`);
  }
  for (const [modelId, model] of Object.entries(caps.models)) {
    if (
      !isPlainObject(model) ||
      !Number.isInteger(model.maxReferences) ||
      !Array.isArray(model.aspectRatios) ||
      !Array.isArray(model.imageSizes) ||
      !isPlainObject(model.outputDimensions)
    ) {
      throw makeCodedError("INVALID_CAPABILITIES", `Malformed model entry "${modelId}".`);
    }
    for (const ar of model.aspectRatios) {
      const sizeMap = model.outputDimensions[ar];
      if (!isPlainObject(sizeMap)) {
        throw makeCodedError("INVALID_CAPABILITIES", `Missing outputDimensions["${ar}"] for ${modelId}.`);
      }
      for (const sz of model.imageSizes) {
        const dims = sizeMap[sz];
        if (!Array.isArray(dims) || dims.length !== 2 || !Number.isInteger(dims[0]) || !Number.isInteger(dims[1])) {
          throw makeCodedError("INVALID_CAPABILITIES", `Missing outputDimensions["${ar}"]["${sz}"] for ${modelId}.`);
        }
      }
    }
  }
  return caps;
}

export function loadLintRules(rulesPath = DEFAULT_LINT_RULES_PATH) {
  const doc = readJsonBounded(rulesPath);
  if (!isPlainObject(doc) || doc.version !== 1 || !Array.isArray(doc.rules) || !Array.isArray(doc.leadVerbs)) {
    throw makeCodedError("INVALID_LINT_RULES", `Invalid lint rules file: ${rulesPath}`);
  }
  return doc;
}

const DEFAULT_RULES_DOC = loadLintRules();
export const LINT_RULES = Object.freeze(DEFAULT_RULES_DOC.rules);

function checkStringBound(val, min, max) {
  return typeof val === "string" && val.length >= min && val.length <= max;
}

function validateReferencesArray(refs, basePointer, errors) {
  if (!Array.isArray(refs)) {
    errors.push({ code: "BRIEF_SCHEMA_INVALID", severity: "error", path: basePointer, message: "references must be an array." });
    return;
  }
  for (let i = 0; i < refs.length; i += 1) {
    const ref = refs[i];
    const ptr = `${basePointer}/${i}`;
    if (!isPlainObject(ref)) {
      errors.push({ code: "BRIEF_SCHEMA_INVALID", severity: "error", path: ptr, message: "Reference entry must be an object." });
      continue;
    }
    if (!isValidRelPath(ref.path)) {
      errors.push({ code: "BRIEF_SCHEMA_INVALID", severity: "error", path: `${ptr}/path`, message: "Reference path must be a safe POSIX relative path." });
    }
    if (!checkStringBound(ref.label, 1, 80)) {
      errors.push({ code: "BRIEF_SCHEMA_INVALID", severity: "error", path: `${ptr}/label`, message: "Reference label must be 1..80 characters." });
    }
    if (!checkStringBound(ref.role, 1, 160)) {
      errors.push({ code: "BRIEF_SCHEMA_INVALID", severity: "error", path: `${ptr}/role`, message: "Reference role must be 1..160 characters." });
    }
  }
}

export function validateBrief(obj, caps = loadCapabilities()) {
  const errors = [];
  const push = (code, ptr, message) => errors.push({ code, severity: "error", path: ptr, message });

  if (!isPlainObject(obj)) {
    push("BRIEF_SCHEMA_INVALID", "/", "Brief must be a JSON object.");
    return { ok: false, errors };
  }

  if (obj.version !== 1) push("BRIEF_SCHEMA_INVALID", "/version", "version must be 1.");
  if (typeof obj.id !== "string" || !BRIEF_ID_RE.test(obj.id)) {
    push("BRIEF_SCHEMA_INVALID", "/id", "id must match /^[a-z0-9-]{3,64}$/.");
  }
  if (typeof obj.operation !== "string" || !OPERATIONS.has(obj.operation)) {
    push("BRIEF_SCHEMA_INVALID", "/operation", "operation must be one of generate, reference-composite, edit, grounded, typographic.");
  }

  // intent
  if (!isPlainObject(obj.intent)) {
    push("BRIEF_SCHEMA_INVALID", "/intent", "intent must be an object.");
  } else {
    if (!checkStringBound(obj.intent.verb, 2, 40)) push("BRIEF_SCHEMA_INVALID", "/intent/verb", "intent.verb must be 2..40 characters.");
    if (!checkStringBound(obj.intent.subject, 3, 400)) push("BRIEF_SCHEMA_INVALID", "/intent/subject", "intent.subject must be 3..400 characters.");
    for (const field of ["action", "location", "composition", "style"]) {
      if (obj.intent[field] !== undefined && !checkStringBound(obj.intent[field], 1, 400)) {
        push("BRIEF_SCHEMA_INVALID", `/intent/${field}`, `intent.${field} must be 1..400 characters.`);
      }
    }
  }

  // creativeDirection
  if (obj.creativeDirection !== undefined) {
    if (!isPlainObject(obj.creativeDirection)) {
      push("BRIEF_SCHEMA_INVALID", "/creativeDirection", "creativeDirection must be an object.");
    } else {
      for (const field of ["lighting", "camera", "lens", "colorGrade"]) {
        if (obj.creativeDirection[field] !== undefined && !checkStringBound(obj.creativeDirection[field], 1, 400)) {
          push("BRIEF_SCHEMA_INVALID", `/creativeDirection/${field}`, `creativeDirection.${field} must be 1..400 characters.`);
        }
      }
      if (obj.creativeDirection.materials !== undefined) {
        const mats = obj.creativeDirection.materials;
        if (!Array.isArray(mats) || mats.length > 8 || mats.some((m) => !checkStringBound(m, 1, 120))) {
          push("BRIEF_SCHEMA_INVALID", "/creativeDirection/materials", "materials must be an array of up to 8 strings (1..120 chars).");
        }
      }
    }
  }

  // text
  if (obj.text !== undefined) {
    if (!Array.isArray(obj.text) || obj.text.length > 6) {
      push("BRIEF_SCHEMA_INVALID", "/text", "text must be an array of at most 6 entries.");
    } else {
      for (let i = 0; i < obj.text.length; i += 1) {
        const item = obj.text[i];
        const ptr = `/text/${i}`;
        if (!isPlainObject(item)) {
          push("BRIEF_SCHEMA_INVALID", ptr, "text item must be an object.");
          continue;
        }
        if (!checkStringBound(item.content, 1, 120)) push("BRIEF_SCHEMA_INVALID", `${ptr}/content`, "text.content must be 1..120 chars.");
        if (!checkStringBound(item.font, 1, 120)) push("BRIEF_SCHEMA_INVALID", `${ptr}/font`, "text.font must be 1..120 chars.");
        if (typeof item.language !== "string" || !BCP47_RE.test(item.language)) {
          push("BRIEF_SCHEMA_INVALID", `${ptr}/language`, "text.language must be a valid BCP-47 tag.");
        }
        if (item.placement !== undefined && !checkStringBound(item.placement, 1, 160)) {
          push("BRIEF_SCHEMA_INVALID", `${ptr}/placement`, "text.placement must be 1..160 chars.");
        }
      }
    }
  }

  // localize
  if (obj.localize !== undefined) {
    if (!Array.isArray(obj.localize) || obj.localize.length > 10 || obj.localize.some((loc) => typeof loc !== "string" || !BCP47_RE.test(loc))) {
      push("BRIEF_SCHEMA_INVALID", "/localize", "localize must be an array of up to 10 valid BCP-47 tags.");
    }
  }

  if (obj.styleFromTokens !== undefined && typeof obj.styleFromTokens !== "boolean") {
    push("BRIEF_SCHEMA_INVALID", "/styleFromTokens", "styleFromTokens must be a boolean.");
  }

  // output + model capabilities
  let modelCap = null;
  if (!isPlainObject(obj.output)) {
    push("BRIEF_SCHEMA_INVALID", "/output", "output must be an object.");
  } else {
    if (typeof obj.output.model !== "string" || !Object.hasOwn(caps.models, obj.output.model)) {
      push("UNKNOWN_MODEL", "/output/model", `Model "${String(obj.output.model)}" is not in model-capabilities.json.`);
    } else {
      modelCap = caps.models[obj.output.model];
      if (!modelCap.aspectRatios.includes(obj.output.aspectRatio)) {
        push("UNSUPPORTED_ASPECT_RATIO", "/output/aspectRatio", `Aspect ratio "${String(obj.output.aspectRatio)}" is not supported by ${obj.output.model}.`);
      }
      if (!modelCap.imageSizes.includes(obj.output.imageSize)) {
        push("UNSUPPORTED_IMAGE_SIZE", "/output/imageSize", `Image size "${String(obj.output.imageSize)}" is not supported by ${obj.output.model}.`);
      }
    }
    if (!MIME_TYPES.has(obj.output.mimeType)) {
      push("BRIEF_SCHEMA_INVALID", "/output/mimeType", "output.mimeType must be image/png, image/jpeg, or image/webp.");
    }
    if (!isValidRelPath(obj.output.path)) {
      push("BRIEF_SCHEMA_INVALID", "/output/path", "output.path must be a safe POSIX relative path.");
    }
  }

  // usage + alt rules
  let placement = null;
  if (!isPlainObject(obj.usage)) {
    push("BRIEF_SCHEMA_INVALID", "/usage", "usage must be an object.");
  } else {
    if (!PLACEMENTS.has(obj.usage.placement)) {
      push("BRIEF_SCHEMA_INVALID", "/usage/placement", "usage.placement must be hero, inline, og, marketing, or decorative.");
    } else {
      placement = obj.usage.placement;
    }
    if (typeof obj.usage.alt !== "string") {
      push("MISSING_ALT", "/usage/alt", "usage.alt must be a string.");
    } else if (placement === "decorative") {
      if (obj.usage.alt.length > 0) {
        push("DECORATIVE_ALT_NOT_EMPTY", "/usage/alt", 'Decorative images must set usage.alt to "".');
      }
    } else if (obj.usage.alt.trim().length === 0) {
      push("MISSING_ALT", "/usage/alt", "Non-decorative images require non-empty usage.alt text.");
    } else if (obj.usage.alt.length > 250) {
      push("BRIEF_SCHEMA_INVALID", "/usage/alt", "usage.alt must be at most 250 characters.");
    }
    for (const dim of ["renderWidth", "renderHeight"]) {
      if (obj.usage[dim] !== undefined && (!Number.isInteger(obj.usage[dim]) || obj.usage[dim] < 1 || obj.usage[dim] > 16384)) {
        push("BRIEF_SCHEMA_INVALID", `/usage/${dim}`, `usage.${dim} must be an integer between 1 and 16384.`);
      }
    }
  }

  // tags + TAG_REQUIRED
  const tagSet = new Set();
  if (!Array.isArray(obj.tags)) {
    push("BRIEF_SCHEMA_INVALID", "/tags", "tags must be an array.");
  } else {
    for (let i = 0; i < obj.tags.length; i += 1) {
      const t = obj.tags[i];
      if (typeof t !== "string" || !TAGS.has(t) || tagSet.has(t)) {
        push("BRIEF_SCHEMA_INVALID", `/tags/${i}`, `Invalid or duplicate tag "${String(t)}".`);
      } else {
        tagSet.add(t);
      }
    }
    if (placement === "hero" && !tagSet.has("hero")) {
      push("TAG_REQUIRED", "/tags", 'Placement "hero" requires the "hero" tag.');
    }
    if (obj.operation === "grounded" && !tagSet.has("grounded-claim")) {
      push("TAG_REQUIRED", "/tags", 'Operation "grounded" requires the "grounded-claim" tag.');
    }
    if (Array.isArray(obj.localize) && obj.localize.length > 0 && !tagSet.has("localized-copy")) {
      push("TAG_REQUIRED", "/tags", 'Non-empty "localize" requires the "localized-copy" tag.');
    }
  }

  // Discriminated union checks per operation
  const maxRefs = modelCap ? modelCap.maxReferences : 14;
  if (obj.operation === "reference-composite") {
    if (!Array.isArray(obj.references) || obj.references.length < 1) {
      push("BRIEF_SCHEMA_INVALID", "/references", "reference-composite requires at least 1 reference.");
    } else {
      validateReferencesArray(obj.references, "/references", errors);
      if (obj.references.length > maxRefs) {
        push("TOO_MANY_REFERENCES", "/references", `Too many references (${obj.references.length} > max ${maxRefs}).`);
      }
    }
    if (!checkStringBound(obj.relationship, 1, 400)) {
      push("BRIEF_SCHEMA_INVALID", "/relationship", "reference-composite requires relationship (1..400 chars).");
    }
  } else if (obj.operation === "edit") {
    if (typeof obj.baseImage !== "string" || obj.baseImage.trim().length === 0) {
      push("EDIT_MISSING_BASE", "/baseImage", "edit operation requires baseImage.");
    } else if (!isValidRelPath(obj.baseImage)) {
      push("BRIEF_SCHEMA_INVALID", "/baseImage", "baseImage must be a safe POSIX relative path.");
    }
    if (!Array.isArray(obj.preserve) || obj.preserve.length < 1) {
      push("EDIT_MISSING_PRESERVE", "/preserve", "edit operation requires at least one preserve[] entry.");
    } else if (obj.preserve.some((p) => !checkStringBound(p, 1, 200))) {
      push("BRIEF_SCHEMA_INVALID", "/preserve", "preserve entries must be 1..200 character strings.");
    }
    if (!Array.isArray(obj.change) || obj.change.length < 1 || obj.change.some((c) => !checkStringBound(c, 1, 200))) {
      push("BRIEF_SCHEMA_INVALID", "/change", "edit operation requires non-empty change[] strings (1..200 chars).");
    }
    if (obj.references !== undefined) {
      validateReferencesArray(obj.references, "/references", errors);
      if (Array.isArray(obj.references) && obj.references.length + 1 > maxRefs) {
        push("TOO_MANY_REFERENCES", "/references", `Total inputs including baseImage (${obj.references.length + 1}) exceed max ${maxRefs}.`);
      }
    }
  } else if (obj.operation === "grounded") {
    if (!isPlainObject(obj.grounding) || !checkStringBound(obj.grounding.search, 1, 400) || !checkStringBound(obj.grounding.analysis, 1, 400)) {
      push("BRIEF_SCHEMA_INVALID", "/grounding", "grounded operation requires grounding.search and grounding.analysis (1..400 chars).");
    }
  } else if (obj.operation === "typographic") {
    if (!Array.isArray(obj.text) || obj.text.length < 1) {
      push("BRIEF_SCHEMA_INVALID", "/text", "typographic operation requires at least one text[] entry.");
    }
  }

  const sorted = sortFindings(errors);
  return { ok: sorted.length === 0, errors: sorted };
}
