#!/usr/bin/env node
/**
 * Frontend Craft Static Auditor (Zero Dependencies, Node >= 20 ESM)
 *
 * Enforces Code Factory reconciled frontend craft rules (SPEC §3.5 + Addendum A1):
 *   Errors:
 *     - CRAFT_TRANSITION_ALL
 *     - CRAFT_REDUCED_MOTION_MISSING
 *   Warnings:
 *     - CRAFT_FONT_FAMILY_LIMIT
 *     - CRAFT_EYEBROW
 *     - CRAFT_DECORATIVE_NUMBERING
 *     - CRAFT_FILLER_COPY
 *     - CRAFT_EM_DASH
 *     - CRAFT_FAKE_TELEMETRY
 *     - CRAFT_VH_SCREEN
 *     - CRAFT_PLACEHOLDER_PERSONA
 *
 * Usage:
 *   node audit-frontend-craft.mjs --dir <src> [--strict] [--json] [--allow-mono] [--ext tsx,jsx,html,css,mdx,astro,svelte,vue]
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const DEFAULT_EXTENSIONS = ["tsx", "jsx", "html", "css", "mdx", "astro", "svelte", "vue"];
export const MAX_FILE_BYTES = 1024 * 1024; // 1 MB
export const MAX_SCAN_FILES = 10_000;

const SKIP_DIRS = new Set([
  "node_modules",
  ".next",
  "dist",
  "build",
  "out",
  "coverage",
  ".git",
]);

const CSS_EXTENSIONS = new Set(["css", "scss", "sass", "less"]);
const JS_EXTENSIONS = new Set(["tsx", "jsx", "ts", "js", "mjs", "cjs"]);
const COPY_EXTENSIONS = new Set(["tsx", "jsx", "html", "htm", "mdx", "astro", "svelte", "vue"]);

const GENERIC_FONT_FAMILIES = new Set([
  "serif",
  "sans-serif",
  "monospace",
  "cursive",
  "fantasy",
  "system-ui",
  "ui-sans-serif",
  "ui-serif",
  "ui-monospace",
  "ui-rounded",
  "math",
  "emoji",
  "fangsong",
  "inherit",
  "initial",
  "unset",
  "revert",
]);

const RULE_META = {
  CRAFT_TRANSITION_ALL: {
    severity: "error",
    message: "Avoid transition: all / transition-all; animate explicit properties (transform, opacity, clip-path).",
  },
  CRAFT_REDUCED_MOTION_MISSING: {
    severity: "error",
    message: "Animations detected without a prefers-reduced-motion / useReducedMotion / motion-reduce guard.",
  },
  CRAFT_FONT_FAMILY_LIMIT: {
    severity: "warning",
    message: "Distinct font family count exceeds craft budget.",
  },
  CRAFT_EYEBROW: {
    severity: "warning",
    message: "Avoid decorative eyebrow/kicker/overline or uppercase tracked-out label patterns.",
  },
  CRAFT_DECORATIVE_NUMBERING: {
    severity: "warning",
    message: "Avoid decorative 01/02, [01], or Roman-numeral heading prefixes.",
  },
  CRAFT_FILLER_COPY: {
    severity: "warning",
    message: "Avoid generic AI filler words in headings; lead with concrete value.",
  },
  CRAFT_EM_DASH: {
    severity: "warning",
    message: "Avoid em-dashes (—) or spaced en-dashes ( – ) in generated UI copy.",
  },
  CRAFT_FAKE_TELEMETRY: {
    severity: "warning",
    message: "Avoid fake LIVE / SCROLL telemetry indicators.",
  },
  CRAFT_VH_SCREEN: {
    severity: "warning",
    message: "Avoid h-screen / min-h-screen / 100vh; prefer 100dvh / min-h-[100dvh] to prevent mobile browser clip.",
  },
  CRAFT_PLACEHOLDER_PERSONA: {
    severity: "warning",
    message: "Avoid placeholder AI persona names, dummy labels, or invented uptime claims in UI copy.",
  },
};

// Strictly linear regular expressions (zero nested quantifiers, ReDoS-safe)
const RE_TRANSITION_ALL_CSS = /(?<![-\w])transition\s*:\s*["']?all\b/i;
const RE_TRANSITION_ALL_CLASS = /(?<![-\w])transition-all(?![-\w])/;

const RE_ANIM_KEYFRAMES = /@keyframes\b/i;
const RE_ANIM_TIMELINE = /(?<![-\w])animation-timeline\s*:/i;
const RE_ANIM_TW = /(?<![-\w])animate-\[/;
const RE_ANIM_CSS = /(?<![-\w])animation\s*:(?!\s*["']?none(?![-\w]))/i;

const RE_REDUCED_MOTION =
  /prefers-reduced-motion|useReducedMotion|motion-reduce:|motion-safe:/;

const RE_CLASS_ATTR =
  /\bclass(?:Name)?\s*=\s*(?:"([^"\n]*)"|'([^'\n]*)'|\{([^}\n]*)\})/g;
const RE_EYEBROW_TOKEN = /^(?:[a-z0-9-]+:)*(?:eyebrow|kicker|overline)/i;
const RE_UPPERCASE_TOKEN = /^(?:[a-z0-9-]+:)*uppercase$/;
const RE_TRACKING_WIDE_TOKEN =
  /^(?:[a-z0-9-]+:)*tracking-(?:wide|wider|widest|\[0\.[1-9][0-9a-zA-Z.%]*\])$/;

const RE_DECORATIVE_NUMBERING =
  /<h[1-3](?:\s[^>\n]*)?>\s*(0\d\b|\[\s*0\d|[IVXL]+\.\s)/;

const RE_HEADING_OPEN = /<h([1-3])(?:\s[^>\n]*)?>/gi;
const RE_FILLER_WORD =
  /\b(?:seamless(?:ly)?|elevate[sd]?|reimagine[sd]?|unleash|supercharge[sd]?|next-level)\b/i;
const RE_HTML_TAG = /<[^>]*>/g;

const RE_EM_DASH = /—| – /;
const RE_FAKE_TELEMETRY = />\s*(LIVE|SCROLL|Scroll ↓)\s*</g;

const RE_VH_CLASS = /(?<![-\w])(?:min-)?h-screen(?![-\w])/;
const RE_VH_UNIT = /(?<![\d.])100vh\b/i;

const RE_PLACEHOLDER_PERSONA =
  /\b(?:John\s+Doe|Jane\s+Doe|Acme\s+Corp|Nexus)\b|LABEL\s*\/\/\s*202\d|\b99\.9[89]%\s*uptime\b/i;

const RE_IGNORE_FILE_BODY = /^\s*@craft-ignore-file\b/;
const RE_IGNORE_NEXT_LINE_BODY = /^\s*@craft-ignore-next-line\b/;

const RE_FONT_FAMILY_DECL = /(?<![-\w])font-family\s*:\s*([^;}\n]+)/i;
const RE_JS_KEYWORD_START =
  /^(?:const|let|var|return|import|export|type|interface|throw|case|default|if|else|for|while|switch|break|continue|function|class)\b/;

export class ConfigError extends Error {
  constructor(message, code = "CONFIG_ERROR") {
    super(message);
    this.name = "ConfigError";
    this.code = code;
    this.exitCode = 2;
  }
}

function readRequiredFlagValue(argv, index, flag) {
  const val = argv[index];
  if (val === undefined || val === "" || val.startsWith("-")) {
    throw new ConfigError(`Missing value for ${flag}.`);
  }
  return val;
}

export function parseArgs(argv) {
  const opts = {
    dir: null,
    strict: false,
    json: false,
    allowMono: false,
    ext: [...DEFAULT_EXTENSIONS],
    help: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--dir" || arg === "-d") {
      opts.dir = readRequiredFlagValue(argv, ++i, arg);
    } else if (arg === "--strict") {
      opts.strict = true;
    } else if (arg === "--json") {
      opts.json = true;
    } else if (arg === "--allow-mono") {
      opts.allowMono = true;
    } else if (arg === "--ext") {
      const raw = readRequiredFlagValue(argv, ++i, arg);
      const parsed = raw
        .split(",")
        .map((s) => s.trim().replace(/^\./, "").toLowerCase())
        .filter(Boolean);
      if (parsed.length === 0 || parsed.some((e) => !/^[a-z0-9]+$/.test(e))) {
        throw new ConfigError(`Invalid --ext list: ${raw}`);
      }
      opts.ext = [...new Set(parsed)];
    } else if (arg === "--help" || arg === "-h") {
      opts.help = true;
    } else {
      throw new ConfigError(`Unknown argument: ${arg}`);
    }
  }

  return opts;
}

export function resolveConfinedDir(dirArg, cwd = process.cwd()) {
  if (!dirArg || typeof dirArg !== "string") {
    throw new ConfigError("--dir <src> is required.");
  }
  if (dirArg.includes("\0")) {
    throw new ConfigError("Invalid directory path containing NUL byte.");
  }
  const cwdReal = fs.realpathSync(cwd);
  const candidate = path.resolve(cwdReal, dirArg);
  if (!fs.existsSync(candidate)) {
    throw new ConfigError(`Directory not found: ${dirArg}`);
  }
  let stat;
  try {
    stat = fs.statSync(candidate);
  } catch {
    throw new ConfigError(`Unable to stat directory: ${dirArg}`);
  }
  if (!stat.isDirectory()) {
    throw new ConfigError(`Path is not a directory: ${dirArg}`);
  }
  const dirReal = fs.realpathSync(candidate);
  const prefix = cwdReal.endsWith(path.sep) ? cwdReal : `${cwdReal}${path.sep}`;
  if (dirReal !== cwdReal && !dirReal.startsWith(prefix)) {
    throw new ConfigError(`Path escapes workspace root: ${dirArg}`, "PATH_ESCAPE");
  }
  return dirReal;
}

function truncateExcerpt(token, maxLen = 120) {
  const clean = String(token).replace(/\s+/g, " ").trim();
  if (clean.length <= maxLen) return clean;
  return clean.slice(0, maxLen);
}

function isWordCharCode(code) {
  return (
    (code >= 48 && code <= 57) || // 0-9
    (code >= 65 && code <= 90) || // A-Z
    (code >= 97 && code <= 122) || // a-z
    code === 95 // _
  );
}

function maskCommentPreservingNewlines(text, start, end) {
  let out = "";
  let segStart = start;
  for (let i = start; i < end; i += 1) {
    if (text.charCodeAt(i) === 10) {
      if (i > segStart) out += " ".repeat(i - segStart);
      out += "\n";
      segStart = i + 1;
    }
  }
  if (end > segStart) out += " ".repeat(end - segStart);
  return out;
}

function countNewlines(text, start, end) {
  let count = 0;
  for (let i = start; i < end; i += 1) {
    if (text.charCodeAt(i) === 10) count += 1;
  }
  return count;
}

/**
 * Single-pass O(n) comment stripper that:
 * - Preserves exact 1-based line numbers (replaces comment chars with spaces, keeps \n).
 * - Detects @craft-ignore-file in the first 5 lines and @craft-ignore-next-line directives.
 * - Preserves URLs (https://...) and JSX/HTML text containing // (e.g., LABEL // 2026).
 */
export function stripComments(content, ext = "tsx") {
  const lowerExt = String(ext).toLowerCase();
  const isCss = CSS_EXTENSIONS.has(lowerExt);
  const isJs = JS_EXTENSIONS.has(lowerExt);
  const len = content.length;

  let ignoreFile = false;
  const ignoredLines = new Set();
  const chunks = [];
  let chunkStart = 0;

  let lineNum = 1;
  let lineStartIdx = 0;
  let lineHasNonWs = false;
  let lineFirstNonWsIdx = -1;
  let lastNonWsChar = "";
  let prevNonWsChar = "";
  let lineHasJsSyntax = false;
  let inTag = false;
  let tagStartsClosing = false;
  let lastTagWasOpening = false;
  let lastTagWasClosing = false;

  // String state (single/double reset at newline to prevent prose apostrophes poisoning lines)
  let inDouble = false;
  let inSingle = false;
  let inTemplate = false;

  const resetLineState = (nextIdx) => {
    lineStartIdx = nextIdx;
    lineHasNonWs = false;
    lineFirstNonWsIdx = -1;
    lastNonWsChar = "";
    prevNonWsChar = "";
    lineHasJsSyntax = false;
    inTag = false;
    tagStartsClosing = false;
    lastTagWasOpening = false;
    lastTagWasClosing = false;
    inDouble = false;
    inSingle = false;
  };

  const inspectDirective = (body, startLine, endLine) => {
    if (startLine <= 5 && RE_IGNORE_FILE_BODY.test(body)) {
      ignoreFile = true;
    }
    if (RE_IGNORE_NEXT_LINE_BODY.test(body)) {
      ignoredLines.add(endLine + 1);
    }
  };

  const isJsLineComment = (pos) => {
    // Full-line // comment (only whitespace before //)
    if (!lineHasNonWs) return true;
    if (!isJs) return false;
    // Never strip URLs like http:// or https://
    if (pos > 0 && content.charCodeAt(pos - 1) === 58) return false; // ':'
    // If preceded by an opening JSX tag on this line (e.g. <p>LABEL // 2026</p>), keep JSX text
    if (lastTagWasOpening) return false;
    // Trailing JS comment after code punctuation (;, ), }, ], ,, ", ', `, or />)
    if (
      lastNonWsChar === ";" ||
      lastNonWsChar === ")" ||
      lastNonWsChar === "}" ||
      lastNonWsChar === "]" ||
      lastNonWsChar === "{" ||
      lastNonWsChar === "(" ||
      lastNonWsChar === "," ||
      lastNonWsChar === '"' ||
      lastNonWsChar === "'" ||
      lastNonWsChar === "`"
    ) {
      return true;
    }
    if (lastNonWsChar === ">" && (prevNonWsChar === "/" || lastTagWasClosing)) {
      return true;
    }
    if (lineHasJsSyntax) return true;
    if (lineFirstNonWsIdx !== -1) {
      const head = content.slice(lineFirstNonWsIdx, Math.min(pos, lineFirstNonWsIdx + 16));
      if (RE_JS_KEYWORD_START.test(head)) return true;
    }
    return false;
  };

  for (let i = 0; i < len; i += 1) {
    const ch = content.charCodeAt(i);

    if (ch === 10) {
      // '\n'
      lineNum += 1;
      resetLineState(i + 1);
      continue;
    }

    // Handle active strings/templates
    if (inDouble) {
      if (ch === 92 && i + 1 < len) {
        i += 1; // escaped char
        if (content.charCodeAt(i) === 10) {
          lineNum += 1;
          resetLineState(i + 1);
        }
      } else if (ch === 34) {
        inDouble = false;
        prevNonWsChar = lastNonWsChar;
        lastNonWsChar = '"';
      }
      continue;
    }

    if (inSingle) {
      if (ch === 92 && i + 1 < len) {
        i += 1;
        if (content.charCodeAt(i) === 10) {
          lineNum += 1;
          resetLineState(i + 1);
        }
      } else if (ch === 39) {
        inSingle = false;
        prevNonWsChar = lastNonWsChar;
        lastNonWsChar = "'";
      }
      continue;
    }

    if (inTemplate) {
      if (ch === 92 && i + 1 < len) {
        i += 1;
        if (content.charCodeAt(i) === 10) {
          lineNum += 1;
          resetLineState(i + 1);
        }
      } else if (ch === 96) {
        inTemplate = false;
        prevNonWsChar = lastNonWsChar;
        lastNonWsChar = "`";
      }
      continue;
    }

    // Block comment: /* ... */
    if (ch === 47 && i + 1 < len && content.charCodeAt(i + 1) === 42) {
      const startLine = lineNum;
      const closeIdx = content.indexOf("*/", i + 2);
      const endIdx = closeIdx === -1 ? len : closeIdx + 2;
      const body = content.slice(i + 2, closeIdx === -1 ? len : closeIdx);
      const nlCount = countNewlines(content, i, endIdx);
      const endLine = startLine + nlCount;
      inspectDirective(body, startLine, endLine);

      chunks.push(content.slice(chunkStart, i));
      chunks.push(maskCommentPreservingNewlines(content, i, endIdx));
      chunkStart = endIdx;
      lineNum = endLine;
      if (nlCount > 0) {
        const lastNl = content.lastIndexOf("\n", endIdx - 1);
        resetLineState(lastNl + 1);
      }
      i = endIdx - 1;
      continue;
    }

    // HTML comment: <!-- ... -->
    if (
      !isCss &&
      ch === 60 &&
      i + 3 < len &&
      content.charCodeAt(i + 1) === 33 &&
      content.charCodeAt(i + 2) === 45 &&
      content.charCodeAt(i + 3) === 45
    ) {
      const startLine = lineNum;
      const closeIdx = content.indexOf("-->", i + 4);
      const endIdx = closeIdx === -1 ? len : closeIdx + 3;
      const body = content.slice(i + 4, closeIdx === -1 ? len : closeIdx);
      const nlCount = countNewlines(content, i, endIdx);
      const endLine = startLine + nlCount;
      inspectDirective(body, startLine, endLine);

      chunks.push(content.slice(chunkStart, i));
      chunks.push(maskCommentPreservingNewlines(content, i, endIdx));
      chunkStart = endIdx;
      lineNum = endLine;
      if (nlCount > 0) {
        const lastNl = content.lastIndexOf("\n", endIdx - 1);
        resetLineState(lastNl + 1);
      }
      i = endIdx - 1;
      continue;
    }

    // Line comment: // ...
    if (ch === 47 && i + 1 < len && content.charCodeAt(i + 1) === 47) {
      if (isJsLineComment(i)) {
        const nlIdx = content.indexOf("\n", i + 2);
        const endIdx = nlIdx === -1 ? len : nlIdx;
        const body = content.slice(i + 2, endIdx);
        inspectDirective(body, lineNum, lineNum);

        chunks.push(content.slice(chunkStart, i));
        chunks.push(" ".repeat(endIdx - i));
        chunkStart = endIdx;
        i = endIdx - 1;
        continue;
      }
    }

    // Enter quotes (avoid treating apostrophes in words like don't as single-quoted strings)
    if (ch === 34) {
      // '"'
      inDouble = true;
      if (!lineHasNonWs) {
        lineHasNonWs = true;
        lineFirstNonWsIdx = i;
      }
      continue;
    }
    if (ch === 39) {
      // "'"
      const prevCode = i > lineStartIdx ? content.charCodeAt(i - 1) : 0;
      if (!isWordCharCode(prevCode)) {
        inSingle = true;
      }
      if (!lineHasNonWs) {
        lineHasNonWs = true;
        lineFirstNonWsIdx = i;
      }
      continue;
    }
    if (ch === 96 && isJs) {
      // '`'
      inTemplate = true;
      if (!lineHasNonWs) {
        lineHasNonWs = true;
        lineFirstNonWsIdx = i;
      }
      continue;
    }

    // Track lightweight line state in O(1)
    if (ch !== 32 && ch !== 9 && ch !== 13) {
      const charStr = content[i];
      if (!lineHasNonWs) {
        lineHasNonWs = true;
        lineFirstNonWsIdx = i;
      }
      if (ch === 60) {
        // '<'
        const nextCh = i + 1 < len ? content.charCodeAt(i + 1) : 0;
        if (nextCh === 47) {
          // '</'
          inTag = true;
          tagStartsClosing = true;
          lastTagWasOpening = false;
        } else if (
          (nextCh >= 65 && nextCh <= 90) ||
          (nextCh >= 97 && nextCh <= 122) ||
          nextCh === 62
        ) {
          inTag = true;
          tagStartsClosing = false;
        }
      } else if (ch === 62) {
        // '>'
        if (inTag) {
          const selfClosing = lastNonWsChar === "/";
          lastTagWasOpening = !tagStartsClosing && !selfClosing;
          lastTagWasClosing = tagStartsClosing;
          inTag = false;
          tagStartsClosing = false;
        }
      } else if (ch === 123) {
        // '{' enters JS expression inside JSX
        lastTagWasOpening = false;
        lastTagWasClosing = false;
        lineHasJsSyntax = true;
      } else if (
        !inTag &&
        !lastTagWasOpening &&
        (ch === 59 || ch === 61 || ch === 40 || ch === 41 || ch === 125 || ch === 91 || ch === 93)
      ) {
        lineHasJsSyntax = true;
      } else if (!inTag) {
        lastTagWasClosing = false;
      }
      prevNonWsChar = lastNonWsChar;
      lastNonWsChar = charStr;
    }
  }

  if (chunkStart < len) {
    chunks.push(content.slice(chunkStart));
  }

  return {
    stripped: chunks.length === 1 ? chunks[0] : chunks.join(""),
    ignoreFile,
    ignoredLines,
  };
}

function buildLineStarts(text) {
  const starts = [0];
  for (let i = 0; i < text.length; i += 1) {
    if (text.charCodeAt(i) === 10) {
      starts.push(i + 1);
    }
  }
  return starts;
}

function offsetToLine(lineStarts, offset) {
  let lo = 0;
  let hi = lineStarts.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lineStarts[mid] <= offset) {
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return hi + 1;
}

function normalizeFontFamilyName(raw) {
  let s = String(raw).trim();
  // Take first font in a comma-separated list
  const commaIdx = s.indexOf(",");
  if (commaIdx !== -1) s = s.slice(0, commaIdx).trim();
  if (
    (s.startsWith('"') && s.endsWith('"')) ||
    (s.startsWith("'") && s.endsWith("'"))
  ) {
    s = s.slice(1, -1).trim();
  }
  if (!s || /^var\s*\(/i.test(s)) return null;
  const collapsed = s.replace(/_/g, " ").replace(/\s+/g, " ").trim();
  const key = collapsed.toLowerCase();
  if (!key || GENERIC_FONT_FAMILIES.has(key)) return null;
  return { key, displayName: collapsed };
}

function registerFont(fontMap, fontList, rawName, file, line) {
  const normalized = normalizeFontFamilyName(rawName);
  if (!normalized) return;
  if (!fontMap.has(normalized.key)) {
    const entry = {
      key: normalized.key,
      displayName: normalized.displayName,
      file,
      line,
    };
    fontMap.set(normalized.key, entry);
    fontList.push(entry);
  }
}

function collectFontsFromFile(file, ext, stripped, lines, ignoredLines, fontMap, fontList) {
  const lowerExt = ext.toLowerCase();
  const isJs = JS_EXTENSIONS.has(lowerExt);

  // 1. @font-face { font-family: ... } (handles multi-line, single-line, and multiple blocks per line)
  const fontFaceRe = /@font-face\b/gi;
  let lineStarts = null;
  let ffMatch;
  while ((ffMatch = fontFaceRe.exec(stripped)) !== null) {
    const openBrace = stripped.indexOf("{", ffMatch.index + ffMatch[0].length);
    if (openBrace === -1) break;
    let depth = 1;
    let pos = openBrace + 1;
    while (pos < stripped.length && depth > 0) {
      const code = stripped.charCodeAt(pos);
      if (code === 123) depth += 1;
      else if (code === 125) depth -= 1;
      pos += 1;
    }
    const blockEnd = pos;
    const blockBody = stripped.slice(openBrace + 1, Math.max(openBrace + 1, blockEnd - 1));
    const fm = RE_FONT_FAMILY_DECL.exec(blockBody);
    if (fm) {
      if (!lineStarts) lineStarts = buildLineStarts(stripped);
      const declOffset = openBrace + 1 + fm.index;
      const lineNum = offsetToLine(lineStarts, declOffset);
      if (!ignoredLines.has(lineNum)) {
        registerFont(fontMap, fontList, fm[1], file, lineNum);
      }
    }
    fontFaceRe.lastIndex = blockEnd;
  }

  for (let idx = 0; idx < lines.length; idx += 1) {
    const lineNum = idx + 1;
    const line = lines[idx];
    const isIgnored = ignoredLines.has(lineNum);

    // 2. Google Fonts URLs: fonts.googleapis.com ... family=...
    if (!isIgnored) {
      const lowerLine = line.toLowerCase();
      let searchFrom = 0;
      while (searchFrom < lowerLine.length) {
        const hit = lowerLine.indexOf("fonts.googleapis.com", searchFrom);
        if (hit === -1) break;
        let end = hit + "fonts.googleapis.com".length;
        while (end < line.length) {
          const code = line.charCodeAt(end);
          if (
            code === 32 || // ' '
            code === 9 || // '\t'
            code === 34 || // '"'
            code === 39 || // "'"
            code === 41 || // ')'
            code === 60 || // '<'
            code === 62 // '>'
          ) {
            break;
          }
          end += 1;
        }
        const urlSlice = line.slice(hit, end).replace(/;+$/, "");
        const qIdx = urlSlice.indexOf("?");
        if (qIdx !== -1) {
          const query = urlSlice.slice(qIdx + 1).replace(/&amp;/gi, "&");
          for (const part of query.split("&")) {
            if (!/^family=/i.test(part)) continue;
            const rawVal = part.slice(7).replace(/\+/g, " ");
            let decoded = rawVal;
            try {
              decoded = decodeURIComponent(rawVal);
            } catch {
              decoded = rawVal;
            }
            for (const famPiece of decoded.split("|")) {
              const colonIdx = famPiece.indexOf(":");
              const famName = (colonIdx === -1 ? famPiece : famPiece.slice(0, colonIdx)).trim();
              if (famName) {
                registerFont(fontMap, fontList, famName, file, lineNum);
              }
            }
          }
        }
        searchFrom = end;
      }
    }
  }

  // 3. next/font/google and next/font/local imports (single-line or multi-line)
  if (!isJs && lowerExt !== "mdx" && lowerExt !== "astro" && lowerExt !== "svelte" && lowerExt !== "vue") {
    return;
  }

  const localFontIdents = [];

  for (let idx = 0; idx < lines.length; idx += 1) {
    if (!/^\s*import\b/.test(lines[idx])) continue;
    const startIdx = idx;
    let endIdx = idx;
    let combined = lines[idx];
    while (
      endIdx < lines.length - 1 &&
      endIdx - startIdx < 40 &&
      !/\bfrom\s+["'][^"']+["']/.test(combined) &&
      !combined.includes(";")
    ) {
      endIdx += 1;
      combined += "\n" + lines[endIdx];
    }

    const fromMatch = /\bfrom\s+["'](next\/font\/(?:google|local))["']/.exec(combined);
    if (!fromMatch) {
      idx = endIdx;
      continue;
    }

    const source = fromMatch[1];
    if (source === "next/font/google") {
      const braceStart = combined.indexOf("{");
      const braceEnd = combined.indexOf("}", braceStart + 1);
      if (braceStart !== -1 && braceEnd !== -1) {
        const inner = combined.slice(braceStart + 1, braceEnd);
        const beforeBraceLines = countNewlines(combined, 0, braceStart);
        let cursorLine = startIdx + 1 + beforeBraceLines;
        for (const piece of inner.split(",")) {
          const trimmedPiece = piece.trim();
          const leadingNl = countNewlines(piece, 0, piece.indexOf(trimmedPiece));
          const specLine = cursorLine + (trimmedPiece ? leadingNl : 0);
          cursorLine += countNewlines(piece, 0, piece.length);
          if (!trimmedPiece) continue;
          if (ignoredLines.has(specLine)) continue;
          const cleaned = trimmedPiece.replace(/^type\s+/, "").split(/\s+as\s+/)[0].trim();
          if (cleaned) {
            registerFont(fontMap, fontList, cleaned, file, specLine);
          }
        }
      }
    } else if (source === "next/font/local") {
      const defMatch = /^\s*import\s+([A-Za-z_$][A-Za-z0-9_$]*)\s+from\b/.exec(combined);
      const importLine = startIdx + 1;
      if (defMatch && !ignoredLines.has(importLine)) {
        localFontIdents.push({ ident: defMatch[1], importLine });
      }
    }

    idx = endIdx;
  }

  for (const { ident, importLine } of localFontIdents) {
    const callRe = new RegExp(`\\b${ident}\\s*\\(`);
    let foundCalls = 0;
    for (let idx = 0; idx < lines.length; idx += 1) {
      const lineNum = idx + 1;
      if (ignoredLines.has(lineNum)) continue;
      if (!callRe.test(lines[idx])) continue;
      foundCalls += 1;
      const varMatch = /\b(?:const|let|var)\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*=/.exec(lines[idx]);
      const name = varMatch ? `local:${varMatch[1]}` : `local:${file}:${lineNum}`;
      registerFont(fontMap, fontList, name, file, lineNum);
    }
    if (foundCalls === 0) {
      registerFont(fontMap, fontList, `local:${file}:${importLine}`, file, importLine);
    }
  }
}

function extractClassTokens(rawAttrValue) {
  return rawAttrValue
    .replace(/["'`,(){}]/g, " ")
    .split(/\s+/)
    .filter(Boolean);
}

function findEyebrowMatch(line) {
  RE_CLASS_ATTR.lastIndex = 0;
  let m;
  while ((m = RE_CLASS_ATTR.exec(line)) !== null) {
    const attrVal = m[1] ?? m[2] ?? m[3] ?? "";
    if (!attrVal) continue;
    const tokens = extractClassTokens(attrVal);
    for (const tok of tokens) {
      if (RE_EYEBROW_TOKEN.test(tok)) {
        return tok;
      }
    }
    let hasUppercase = false;
    let trackingToken = null;
    for (const tok of tokens) {
      if (RE_UPPERCASE_TOKEN.test(tok)) hasUppercase = true;
      if (RE_TRACKING_WIDE_TOKEN.test(tok)) trackingToken = tok;
    }
    if (hasUppercase && trackingToken) {
      return `uppercase ${trackingToken}`;
    }
  }
  return null;
}

function findFillerInSameLineHeadings(line) {
  const lower = line.toLowerCase();
  RE_HEADING_OPEN.lastIndex = 0;
  let m;
  while ((m = RE_HEADING_OPEN.exec(line)) !== null) {
    const level = m[1];
    const openEnd = m.index + m[0].length;
    const closeTag = `</h${level}>`;
    const closeIdx = lower.indexOf(closeTag, openEnd);
    if (closeIdx === -1) continue;
    const inner = line.slice(openEnd, closeIdx).replace(RE_HTML_TAG, " ");
    const filler = RE_FILLER_WORD.exec(inner);
    if (filler) return filler[0];
    RE_HEADING_OPEN.lastIndex = closeIdx + closeTag.length;
  }
  return null;
}

function findAnimationTrigger(line) {
  let m = RE_ANIM_KEYFRAMES.exec(line);
  if (m) return m[0];
  m = RE_ANIM_TIMELINE.exec(line);
  if (m) return m[0];
  m = RE_ANIM_TW.exec(line);
  if (m) return m[0];
  m = RE_ANIM_CSS.exec(line);
  if (m) return m[0].trim();
  return null;
}

/**
 * Pure deterministic auditor operating on an array of `{ file, content, ext }` items.
 * Assumes `files` may be unsorted; sorts by POSIX `file` path before scanning.
 */
export function auditFiles(files, { strict = false, allowMono = false } = {}) {
  const sorted = [...files].sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0));

  const findings = [];
  const emittedKeys = new Set();
  const addFinding = (file, line, id, excerpt) => {
    const dedupKey = `${file}\0${line}\0${id}`;
    if (emittedKeys.has(dedupKey)) return;
    emittedKeys.add(dedupKey);
    const meta = RULE_META[id];
    findings.push({
      file,
      line,
      id,
      severity: meta.severity,
      excerpt: truncateExcerpt(excerpt),
    });
  };

  let firstAnimTrigger = null;
  let hasReducedMotionGuard = false;
  const fontMap = new Map();
  const fontList = [];

  for (const entry of sorted) {
    const ext = (entry.ext || path.extname(entry.file).slice(1)).toLowerCase();
    const { stripped, ignoreFile, ignoredLines } = stripComments(entry.content, ext);
    if (ignoreFile) continue;

    const isCss = CSS_EXTENSIONS.has(ext);
    const isCopy = COPY_EXTENSIONS.has(ext);
    const lines = stripped.split("\n");

    // Cross-file reduced-motion guard check
    if (!hasReducedMotionGuard && RE_REDUCED_MOTION.test(stripped)) {
      hasReducedMotionGuard = true;
    }

    // Cross-file font family collection
    collectFontsFromFile(entry.file, ext, stripped, lines, ignoredLines, fontMap, fontList);

    // Multi-line-capable fake telemetry check (markup files only)
    if (!isCss) {
      let lineStarts = null;
      RE_FAKE_TELEMETRY.lastIndex = 0;
      let tm;
      while ((tm = RE_FAKE_TELEMETRY.exec(stripped)) !== null) {
        if (!lineStarts) lineStarts = buildLineStarts(stripped);
        const tokenOffset = tm.index + tm[0].indexOf(tm[1]);
        const lineNum = offsetToLine(lineStarts, tokenOffset);
        if (!ignoredLines.has(lineNum)) {
          addFinding(entry.file, lineNum, "CRAFT_FAKE_TELEMETRY", tm[1]);
        }
      }
    }

    for (let idx = 0; idx < lines.length; idx += 1) {
      const lineNum = idx + 1;
      if (ignoredLines.has(lineNum)) continue;
      const line = lines[idx].endsWith("\r") ? lines[idx].slice(0, -1) : lines[idx];
      if (!line.trim()) continue;

      // 1. CRAFT_TRANSITION_ALL (error)
      const tCss = RE_TRANSITION_ALL_CSS.exec(line);
      if (tCss) {
        addFinding(entry.file, lineNum, "CRAFT_TRANSITION_ALL", tCss[0]);
      } else {
        const tClass = RE_TRANSITION_ALL_CLASS.exec(line);
        if (tClass) {
          addFinding(entry.file, lineNum, "CRAFT_TRANSITION_ALL", tClass[0]);
        }
      }

      // 2. Track first animation trigger for CRAFT_REDUCED_MOTION_MISSING
      if (!firstAnimTrigger) {
        const animToken = findAnimationTrigger(line);
        if (animToken) {
          firstAnimTrigger = { file: entry.file, line: lineNum, excerpt: animToken };
        }
      }

      // 4. CRAFT_EYEBROW (warning)
      if (!isCss) {
        const eyebrowToken = findEyebrowMatch(line);
        if (eyebrowToken) {
          addFinding(entry.file, lineNum, "CRAFT_EYEBROW", eyebrowToken);
        }
      }

      // 5. CRAFT_DECORATIVE_NUMBERING (warning)
      if (!isCss) {
        const numMatch = RE_DECORATIVE_NUMBERING.exec(line);
        if (numMatch) {
          addFinding(entry.file, lineNum, "CRAFT_DECORATIVE_NUMBERING", numMatch[1].trim());
        }
      }

      // 6. CRAFT_FILLER_COPY (warning)
      if (!isCss) {
        const fillerToken = findFillerInSameLineHeadings(line);
        if (fillerToken) {
          addFinding(entry.file, lineNum, "CRAFT_FILLER_COPY", fillerToken);
        }
      }

      // 7. CRAFT_EM_DASH (warning, copy/markup only — never CSS)
      if (isCopy) {
        const dashMatch = RE_EM_DASH.exec(line);
        if (dashMatch) {
          addFinding(entry.file, lineNum, "CRAFT_EM_DASH", dashMatch[0].trim());
        }
      }

      // 9. CRAFT_VH_SCREEN (warning, Addendum A1)
      const vhClass = RE_VH_CLASS.exec(line);
      if (vhClass) {
        addFinding(entry.file, lineNum, "CRAFT_VH_SCREEN", vhClass[0]);
      } else {
        const vhUnit = RE_VH_UNIT.exec(line);
        if (vhUnit) {
          addFinding(entry.file, lineNum, "CRAFT_VH_SCREEN", vhUnit[0]);
        }
      }

      // 10. CRAFT_PLACEHOLDER_PERSONA (warning, Addendum A1, copy/markup only)
      if (isCopy) {
        const personaMatch = RE_PLACEHOLDER_PERSONA.exec(line);
        if (personaMatch) {
          addFinding(entry.file, lineNum, "CRAFT_PLACEHOLDER_PERSONA", personaMatch[0]);
        }
      }
    }
  }

  // Finalize cross-file rule: CRAFT_REDUCED_MOTION_MISSING
  if (firstAnimTrigger && !hasReducedMotionGuard) {
    addFinding(
      firstAnimTrigger.file,
      firstAnimTrigger.line,
      "CRAFT_REDUCED_MOTION_MISSING",
      firstAnimTrigger.excerpt
    );
  }

  // Finalize cross-file rule: CRAFT_FONT_FAMILY_LIMIT
  const fontLimit = allowMono ? 3 : 2;
  if (fontList.length > fontLimit) {
    const exceeding = fontList[fontLimit];
    addFinding(
      exceeding.file,
      exceeding.line,
      "CRAFT_FONT_FAMILY_LIMIT",
      `${exceeding.displayName} (${fontList.length}/${fontLimit})`
    );
  }

  // Deterministic sort by file, line, id
  findings.sort((a, b) => {
    if (a.file !== b.file) return a.file < b.file ? -1 : 1;
    if (a.line !== b.line) return a.line - b.line;
    if (a.id !== b.id) return a.id < b.id ? -1 : 1;
    return 0;
  });

  let errors = 0;
  let warnings = 0;
  for (const f of findings) {
    if (f.severity === "error") errors += 1;
    else warnings += 1;
  }

  const failed = errors > 0 || (strict && warnings > 0);
  return {
    status: failed ? "FAIL" : "PASS",
    errors,
    warnings,
    findings,
  };
}

function collectSourceFiles(rootDir, extSet, maxFiles = MAX_SCAN_FILES, maxBytes = MAX_FILE_BYTES) {
  const collected = [];

  const walk = (dir) => {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name)) {
          walk(fullPath);
        }
      } else if (entry.isFile()) {
        const ext = path.extname(entry.name).slice(1).toLowerCase();
        if (!ext || !extSet.has(ext)) continue;
        const stat = fs.statSync(fullPath);
        if (stat.size > maxBytes) continue;
        const relPosix = path.relative(rootDir, fullPath).split(path.sep).join("/");
        collected.push({ fullPath, file: relPosix, ext });
        if (collected.length > maxFiles) {
          throw new ConfigError(
            `SCAN_LIMIT: Scanned file count exceeds limit of ${maxFiles}.`,
            "SCAN_LIMIT"
          );
        }
      }
    }
  };

  walk(rootDir);
  collected.sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0));
  return collected;
}

export function auditDirectory(
  dirArg,
  {
    cwd = process.cwd(),
    strict = false,
    allowMono = false,
    ext = DEFAULT_EXTENSIONS,
    maxFiles = MAX_SCAN_FILES,
    maxBytes = MAX_FILE_BYTES,
  } = {}
) {
  const dirReal = resolveConfinedDir(dirArg, cwd);
  const extSet = new Set(ext.map((e) => e.replace(/^\./, "").toLowerCase()));
  const descriptors = collectSourceFiles(dirReal, extSet, maxFiles, maxBytes);
  const files = descriptors.map((d) => ({
    file: d.file,
    ext: d.ext,
    content: fs.readFileSync(d.fullPath, "utf8"),
  }));
  return auditFiles(files, { strict, allowMono });
}

function formatTextLines(report) {
  return report.findings.map((f) => {
    const msg = RULE_META[f.id]?.message ?? f.id;
    return `${f.file}:${f.line} [${f.id}] (${f.severity}) ${msg} [${f.excerpt}]`;
  });
}

function main() {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (err) {
    const code = err instanceof ConfigError ? err.code : "CONFIG_ERROR";
    console.error(`${code}: ${err.message}`);
    process.exit(2);
  }

  if (opts.help) {
    console.log(
      "Usage: node audit-frontend-craft.mjs --dir <src> [--strict] [--json] [--allow-mono] [--ext tsx,jsx,html,css,mdx,astro,svelte,vue]"
    );
    process.exit(0);
  }

  let report;
  try {
    report = auditDirectory(opts.dir, {
      cwd: process.cwd(),
      strict: opts.strict,
      allowMono: opts.allowMono,
      ext: opts.ext,
    });
  } catch (err) {
    const code = err instanceof ConfigError ? err.code : "CONFIG_ERROR";
    console.error(`${code}: ${err.message}`);
    process.exit(2);
  }

  if (opts.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    const lines = formatTextLines(report);
    if (report.status === "FAIL") {
      for (const line of lines) console.error(line);
      console.error(
        `FAIL: ${report.errors} error(s), ${report.warnings} warning(s).`
      );
    } else {
      for (const line of lines) console.log(line);
      console.log(
        `PASS: ${report.errors} error(s), ${report.warnings} warning(s).`
      );
    }
  }

  process.exit(report.status === "FAIL" ? 1 : 0);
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
