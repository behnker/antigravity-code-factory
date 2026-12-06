import * as fs from "node:fs";
import { redactSecrets, sanitizeText, truncateUtf8 } from "./redaction.js";
import { resolveSafeWorkspacePath, validateWorkspaceRoot } from "./workspace-guard.js";

export const ALLOWLISTED_MEMORY_DOCS = [
  "handover.md",
  "tasks.md",
  "qa-report.md",
  "feature-map.md",
  "auto-memory.md",
  "architecture.md",
] as const;

export type MemoryDocName = (typeof ALLOWLISTED_MEMORY_DOCS)[number];

export const MAX_MEMORY_DOC_BYTES = 256 * 1024; // 256 KiB
export const MAX_AUTO_MEMORY_LINES = 200;
export const MAX_AUTO_MEMORY_BYTES = 3072;

export interface MemoryDocResult {
  exists: boolean;
  doc: MemoryDocName;
  relativePath: string;
  content: string;
  byteLength: number;
  lineCount: number;
  truncated: boolean;
}

export interface TaskChecklistItem {
  text: string;
  done: boolean;
  section: string;
}

export interface FeatureMapTargetSummary {
  feature: string;
  route: string;
  expectedStatus?: number;
  selectorCount: number;
}

export interface AutoMemoryMeter {
  exists: boolean;
  lines: number;
  maxLines: number;
  bytes: number;
  maxBytes: number;
  withinBudget: boolean;
  lineUtilizationPct: number;
  byteUtilizationPct: number;
}

export interface WorkspaceOverview {
  workspaceRoot: string;
  hasMemoryDir: boolean;
  stage: string;
  handover: {
    exists: boolean;
    timestamp: string;
    branch: string;
    excerpt: string;
  };
  tasks: {
    done: number;
    pending: number;
    total: number;
    items: TaskChecklistItem[];
  };
  qa: {
    exists: boolean;
    verdict: "SHIP" | "BLOCK" | "UNKNOWN";
    summary: string;
  };
  featureMap: {
    exists: boolean;
    featureCount: number;
    baseUrl: string;
    routes: string[];
    targets: FeatureMapTargetSummary[];
  };
  autoMemory: AutoMemoryMeter;
  availableDocs: Array<{
    doc: MemoryDocName;
    relativePath: string;
    exists: boolean;
    bytes: number;
    lines: number;
  }>;
}

function countLines(text: string): number {
  if (!text) return 0;
  return text.split(/\r?\n/).length - (text.endsWith("\n") ? 1 : 0);
}

export function readMemoryDoc(
  workspaceRoot: string,
  doc: MemoryDocName,
  maxBytes = MAX_MEMORY_DOC_BYTES,
): MemoryDocResult {
  const canonicalRoot = validateWorkspaceRoot(workspaceRoot);
  if (!(ALLOWLISTED_MEMORY_DOCS as readonly string[]).includes(doc)) {
    throw new Error(`Document '${String(doc)}' is not in the .memory/ allowlist.`);
  }

  const relativePath = `.memory/${doc}`;
  const resolved = resolveSafeWorkspacePath(canonicalRoot, relativePath, {
    requireExists: false,
    requireFile: true,
  });

  if (!resolved.exists) {
    return {
      exists: false,
      doc,
      relativePath,
      content: "",
      byteLength: 0,
      lineCount: 0,
      truncated: false,
    };
  }

  const rawText = fs.readFileSync(resolved.absolutePath, "utf8");
  const redacted = redactSecrets(rawText);
  const fullLines = countLines(redacted);
  const bounded = truncateUtf8(redacted, maxBytes);

  return {
    exists: true,
    doc,
    relativePath,
    content: bounded.text,
    byteLength: bounded.byteLength,
    lineCount: fullLines,
    truncated: bounded.truncated,
  };
}

export function readAutoMemoryMeter(workspaceRoot: string): AutoMemoryMeter {
  try {
    const canonicalRoot = validateWorkspaceRoot(workspaceRoot);
    const resolved = resolveSafeWorkspacePath(canonicalRoot, ".memory/auto-memory.md", {
      requireExists: false,
      requireFile: true,
    });
    if (!resolved.exists) {
      return {
        exists: false,
        lines: 0,
        maxLines: MAX_AUTO_MEMORY_LINES,
        bytes: 0,
        maxBytes: MAX_AUTO_MEMORY_BYTES,
        withinBudget: true,
        lineUtilizationPct: 0,
        byteUtilizationPct: 0,
      };
    }
    const raw = fs.readFileSync(resolved.absolutePath, "utf8");
    const lines = countLines(raw);
    const bytes = Buffer.byteLength(raw, "utf8");
    const withinBudget = lines <= MAX_AUTO_MEMORY_LINES && bytes <= MAX_AUTO_MEMORY_BYTES;
    return {
      exists: true,
      lines,
      maxLines: MAX_AUTO_MEMORY_LINES,
      bytes,
      maxBytes: MAX_AUTO_MEMORY_BYTES,
      withinBudget,
      lineUtilizationPct: Math.min(100, Math.round((lines / MAX_AUTO_MEMORY_LINES) * 100)),
      byteUtilizationPct: Math.min(100, Math.round((bytes / MAX_AUTO_MEMORY_BYTES) * 100)),
    };
  } catch {
    return {
      exists: false,
      lines: 0,
      maxLines: MAX_AUTO_MEMORY_LINES,
      bytes: 0,
      maxBytes: MAX_AUTO_MEMORY_BYTES,
      withinBudget: true,
      lineUtilizationPct: 0,
      byteUtilizationPct: 0,
    };
  }
}

function parseTasksMarkdown(content: string): {
  done: number;
  pending: number;
  total: number;
  items: TaskChecklistItem[];
} {
  let currentSection = "General";
  let done = 0;
  let pending = 0;
  const items: TaskChecklistItem[] = [];

  for (const rawLine of content.split(/\r?\n/)) {
    const headingMatch = rawLine.match(/^##+\s+(.+?)\s*$/);
    if (headingMatch?.[1]) {
      currentSection = sanitizeText(headingMatch[1], 80);
      continue;
    }
    const checkMatch = rawLine.match(/^\s*[-*]\s+\[([ xX])\]\s+(.+)$/);
    if (checkMatch) {
      const isDone = checkMatch[1]?.toLowerCase() === "x";
      if (isDone) done += 1;
      else pending += 1;
      if (items.length < 40) {
        items.push({
          done: isDone,
          section: currentSection,
          text: sanitizeText(checkMatch[2] ?? "", 220),
        });
      }
    }
  }

  return { done, pending, total: done + pending, items };
}

function parseQaReport(content: string): {
  verdict: "SHIP" | "BLOCK" | "UNKNOWN";
  summary: string;
} {
  if (!content.trim()) {
    return { verdict: "UNKNOWN", summary: "" };
  }

  let verdict: "SHIP" | "BLOCK" | "UNKNOWN" = "UNKNOWN";
  const verdictLine = content.match(/(?:verdict|status)\s*[:*_-]*\s*`?\*?\*?(SHIP|BLOCK)\b/i);
  if (verdictLine?.[1]) {
    verdict = verdictLine[1].toUpperCase() === "SHIP" ? "SHIP" : "BLOCK";
  } else if (/\bBLOCK\b/.test(content)) {
    verdict = "BLOCK";
  } else if (/\bSHIP\b/.test(content)) {
    verdict = "SHIP";
  }

  const lines = content
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("#") && !l.startsWith("---"));
  const summary = sanitizeText(lines.slice(0, 4).join(" "), 400);
  return { verdict, summary };
}

function parseFeatureMap(content: string): {
  featureCount: number;
  baseUrl: string;
  routes: string[];
  targets: FeatureMapTargetSummary[];
} {
  if (!content.trim()) {
    return { featureCount: 0, baseUrl: "", routes: [], targets: [] };
  }

  // Count ### N. feature index headings
  const headingMatches = content.match(/^###\s+\d+\.\s+.+$/gm) ?? [];
  let baseUrl = "";
  const targets: FeatureMapTargetSummary[] = [];
  const routesSet = new Set<string>();

  const fencedMatch = content.match(/```json\s+feature-map\s*\n([\s\S]*?)```/i);
  if (fencedMatch?.[1]) {
    try {
      const parsed = JSON.parse(fencedMatch[1]) as {
        baseUrl?: unknown;
        targets?: Array<{
          feature?: unknown;
          route?: unknown;
          expectedStatus?: unknown;
          selectors?: unknown;
        }>;
      };
      if (typeof parsed.baseUrl === "string") {
        baseUrl = sanitizeText(parsed.baseUrl, 200);
      }
      if (Array.isArray(parsed.targets)) {
        for (const t of parsed.targets.slice(0, 50)) {
          const feature = sanitizeText(t.feature ?? "unnamed", 80);
          const route = sanitizeText(t.route ?? "/", 160);
          if (route) routesSet.add(route);
          targets.push({
            feature,
            route,
            expectedStatus: typeof t.expectedStatus === "number" ? t.expectedStatus : undefined,
            selectorCount: Array.isArray(t.selectors) ? t.selectors.length : 0,
          });
        }
      }
    } catch {
      // Ignore malformed JSON block gracefully
    }
  }

  const featureCount = Math.max(headingMatches.length, targets.length);
  return {
    featureCount,
    baseUrl,
    routes: Array.from(routesSet).slice(0, 30),
    targets,
  };
}

function parseHandover(content: string): {
  timestamp: string;
  branch: string;
  excerpt: string;
} {
  if (!content.trim()) {
    return { timestamp: "", branch: "", excerpt: "" };
  }
  const tsMatch = content.match(/\*\*Timestamp:\*\*\s*(.+)/i);
  const brMatch = content.match(/\*\*Git Branch(?: & Commit)?:\*\*\s*(.+)/i);
  const execMatch = content.match(/##\s*1\.\s*Executive Summary\s*\n+([\s\S]*?)(?=\n##\s|$)/i);
  const excerptSource = execMatch?.[1] ?? content;
  return {
    timestamp: sanitizeText(tsMatch?.[1] ?? "", 80),
    branch: sanitizeText(brMatch?.[1] ?? "", 120),
    excerpt: sanitizeText(excerptSource.replace(/\s+/g, " "), 500),
  };
}

function inferStage(
  hasMemoryDir: boolean,
  tasks: { done: number; pending: number },
  qa: { exists: boolean; verdict: "SHIP" | "BLOCK" | "UNKNOWN" },
): string {
  if (!hasMemoryDir) return "Uninitialized (run cf-bootstrap)";
  if (qa.exists && qa.verdict === "BLOCK") return "Stage 4 — QA Blocked (Remediation Required)";
  if (qa.exists && qa.verdict === "SHIP" && tasks.pending === 0) return "Stage 5 — Ready for Staging / Shipped";
  if (qa.exists && qa.verdict === "SHIP") return "Stage 4 — QA Cleared (SHIP)";
  if (tasks.pending > 0) return "Stage 3 — Active Implementation";
  return "Stage 1–2 — Discovery & Specification";
}

export function readWorkspaceOverview(workspaceRoot: string): WorkspaceOverview {
  const canonicalRoot = validateWorkspaceRoot(workspaceRoot);
  let hasMemoryDir = false;
  try {
    const memCheck = resolveSafeWorkspacePath(canonicalRoot, ".memory", { requireExists: false });
    hasMemoryDir = memCheck.exists && fs.statSync(memCheck.absolutePath).isDirectory();
  } catch {
    hasMemoryDir = false;
  }

  const docResults = new Map<MemoryDocName, MemoryDocResult>();
  const availableDocs: WorkspaceOverview["availableDocs"] = [];

  for (const doc of ALLOWLISTED_MEMORY_DOCS) {
    try {
      const res = readMemoryDoc(canonicalRoot, doc, MAX_MEMORY_DOC_BYTES);
      docResults.set(doc, res);
      availableDocs.push({
        doc,
        relativePath: res.relativePath,
        exists: res.exists,
        bytes: res.byteLength,
        lines: res.lineCount,
      });
    } catch {
      availableDocs.push({
        doc,
        relativePath: `.memory/${doc}`,
        exists: false,
        bytes: 0,
        lines: 0,
      });
    }
  }

  const handoverDoc = docResults.get("handover.md");
  const tasksDoc = docResults.get("tasks.md");
  const qaDoc = docResults.get("qa-report.md");
  const featureMapDoc = docResults.get("feature-map.md");

  const handoverParsed = parseHandover(handoverDoc?.content ?? "");
  const tasksParsed = parseTasksMarkdown(tasksDoc?.content ?? "");
  const qaParsed = parseQaReport(qaDoc?.content ?? "");
  const featureMapParsed = parseFeatureMap(featureMapDoc?.content ?? "");
  const autoMemory = readAutoMemoryMeter(canonicalRoot);

  const stage = inferStage(hasMemoryDir, tasksParsed, {
    exists: Boolean(qaDoc?.exists),
    verdict: qaParsed.verdict,
  });

  return {
    workspaceRoot: canonicalRoot,
    hasMemoryDir,
    stage,
    handover: {
      exists: Boolean(handoverDoc?.exists),
      ...handoverParsed,
    },
    tasks: tasksParsed,
    qa: {
      exists: Boolean(qaDoc?.exists),
      ...qaParsed,
    },
    featureMap: {
      exists: Boolean(featureMapDoc?.exists),
      ...featureMapParsed,
    },
    autoMemory,
    availableDocs,
  };
}
