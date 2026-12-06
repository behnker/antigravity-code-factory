import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import {
  RESOURCE_MIME_TYPE,
  registerAppResource,
  registerAppTool,
} from "@modelcontextprotocol/ext-apps/server";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import {
  CheckpointBridge,
  CheckpointBridgeError,
  ConfirmationTokenStore,
  type PythonRunner,
} from "./checkpoint-bridge.js";
import {
  ALLOWLISTED_MEMORY_DOCS,
  readMemoryDoc,
  readWorkspaceOverview,
} from "./memory-reader.js";
import {
  OPEN_TOOL_MAX_BYTES,
  boundByteResult,
  redactSecrets,
  truncateUtf8,
} from "./redaction.js";
import { SidecarBridge } from "./sidecar-bridge.js";
import {
  MAX_UI_HTML_BYTES,
  WorkspaceGuardError,
  resolveMissionControlRoot,
  resolvePluginRoot,
  resolveSafeWorkspacePath,
  validateDevHtmlOverride,
  validateWorkspaceRoot,
} from "./workspace-guard.js";

export const SERVER_NAME = "code-factory-mission-control";
export const PLUGIN_VERSION = "3.2.0";
export const APP_RESOURCE_URI = "ui://mission-control/app.html";

const STRICT_UI_META = {
  ui: {
    prefersBorder: false,
    csp: {
      connectDomains: [] as string[],
      resourceDomains: [] as string[],
      frameDomains: [] as string[],
      baseUriDomains: [] as string[],
    },
  },
};

export interface MissionControlServerOptions {
  pluginRoot?: string;
  missionControlRoot?: string;
  defaultWorkspaceRoot?: string;
  env?: Record<string, string | undefined>;
  pythonRunner?: PythonRunner;
  tokenStore?: ConfirmationTokenStore;
  htmlPath?: string;
}

function formatErrorResult(err: unknown): {
  isError: true;
  content: Array<{ type: "text"; text: string }>;
  structuredContent: Record<string, unknown>;
} {
  const code =
    err instanceof WorkspaceGuardError || err instanceof CheckpointBridgeError
      ? err.code
      : "INTERNAL_ERROR";
  const rawMessage = err instanceof Error ? err.message : String(err);
  const safeMessage = redactSecrets(rawMessage).slice(0, 600);
  return {
    isError: true,
    content: [{ type: "text", text: `[${code}] ${safeMessage}` }],
    structuredContent: {
      ok: false,
      code,
      error: safeMessage,
    },
  };
}

function loadAppHtml(
  pluginRoot: string,
  missionControlRoot: string,
  env: Record<string, string | undefined>,
  explicitHtmlPath?: string,
): string {
  const devOverride = validateDevHtmlOverride(env.CF_MISSION_CONTROL_HTML, pluginRoot);
  const targetPath = devOverride ?? explicitHtmlPath ?? path.join(missionControlRoot, "dist", "app.html");

  if (!fs.existsSync(targetPath)) {
    throw new Error(
      "Mission Control UI bundle (dist/app.html) is missing. Run 'npm run build' in mcp-apps/mission-control.",
    );
  }
  const lst = fs.lstatSync(targetPath);
  if (lst.isSymbolicLink() || !lst.isFile()) {
    throw new Error("Refusing non-regular or symlinked UI HTML bundle.");
  }
  const html = fs.readFileSync(targetPath, "utf8");
  const bytes = Buffer.byteLength(html, "utf8");
  if (bytes === 0 || bytes >= MAX_UI_HTML_BYTES) {
    throw new Error(`UI HTML bundle size out of range (${bytes} bytes).`);
  }
  return html;
}

export function createMissionControlServer(options: MissionControlServerOptions = {}): {
  server: McpServer;
  tokenStore: ConfirmationTokenStore;
  pluginRoot: string;
} {
  const env = options.env ?? process.env;
  const pluginRoot = options.pluginRoot ?? resolvePluginRoot(env);
  const missionControlRoot = options.missionControlRoot ?? resolveMissionControlRoot(pluginRoot);
  const tokenStore = options.tokenStore ?? new ConfirmationTokenStore();

  const checkpointBridge = new CheckpointBridge({
    pluginRoot,
    env,
    runner: options.pythonRunner,
    tokenStore,
  });

  const sidecarBridge = new SidecarBridge({
    pluginRoot,
    env,
    runner: options.pythonRunner,
  });

  const resolveWs = (workspacePath?: string): string =>
    validateWorkspaceRoot(workspacePath?.trim() || options.defaultWorkspaceRoot || process.cwd());

  const server = new McpServer(
    {
      name: SERVER_NAME,
      version: PLUGIN_VERSION,
    },
    {
      capabilities: {
        resources: {},
        tools: {},
      },
    },
  );

  // 1. Register single-file MCP App HTML resource (strict default-src 'none' CSP)
  registerAppResource(
    server,
    "Mission Control",
    APP_RESOURCE_URI,
    {
      description:
        "Enterprise Code Factory v3.2.0 interactive Mission Control dashboard (.memory/, QA & feature map, Git-Shadow rewind, sidecar telemetry).",
      mimeType: RESOURCE_MIME_TYPE,
      _meta: STRICT_UI_META,
    },
    async () => {
      const html = loadAppHtml(pluginRoot, missionControlRoot, env, options.htmlPath);
      return {
        contents: [
          {
            uri: APP_RESOURCE_URI,
            mimeType: RESOURCE_MIME_TYPE,
            text: html,
            _meta: STRICT_UI_META,
          },
        ],
      };
    },
  );

  // 2. Register Model + App entrypoint tool (accepts `{}` empty input!)
  registerAppTool(
    server,
    "open_mission_control",
    {
      title: "Mission Control",
      description:
        "Open the Enterprise Code Factory Mission Control dashboard for live .memory/ SDLC state, QA & feature-map inspection, two-phase Git-Shadow rewind, and sidecar telemetry.",
      inputSchema: {
        workspacePath: z.string().max(400).optional(),
        tab: z.enum(["overview", "qa", "checkpoints", "telemetry"]).optional(),
        conversationId: z.string().max(128).optional(),
      },
      _meta: {
        ui: {
          resourceUri: APP_RESOURCE_URI,
        },
        "com.google.antigravity/ui": {
          entrypoints: [
            { type: "aux_pane", title: "Mission Control" },
            { type: "global", title: "Mission Control" },
          ],
        },
      },
    },
    async (args) => {
      try {
        const workspaceRoot = resolveWs(args.workspacePath);
        const activeTab = args.tab ?? "overview";
        const overview = readWorkspaceOverview(workspaceRoot);

        let sidecarSummary = {
          running: false,
          spoolCount: 0,
          auditBytes: 0,
          autoMemoryLines: overview.autoMemory.lines,
          autoMemoryBytes: overview.autoMemory.bytes,
          autoMemoryWithinBudget: overview.autoMemory.withinBudget,
        };
        try {
          const st = await sidecarBridge.getStatus({ workspaceRoot, auditLimit: 5 });
          sidecarSummary = {
            running: st.running,
            spoolCount: st.spoolCount,
            auditBytes: st.auditBytes,
            autoMemoryLines: st.autoMemory.lines,
            autoMemoryBytes: st.autoMemory.bytes,
            autoMemoryWithinBudget: st.autoMemory.withinBudget,
          };
        } catch {
          // Non-fatal: keep default summary
        }

        let topCheckpoints: Array<Record<string, unknown>> = [];
        try {
          const list = await checkpointBridge.listCheckpoints({
            workspaceRoot,
            conversationId: args.conversationId,
            limit: 10,
          });
          topCheckpoints = list.checkpoints.map((c) => ({
            checkpointId: c.checkpointId,
            kind: c.kind,
            snapshotType: c.snapshotType,
            snapshotSha: c.snapshotSha,
            timestamp: c.timestamp,
            branch: c.branch,
            targetSummary: c.targetSummary,
          }));
        } catch {
          topCheckpoints = [];
        }

        const rawStructured = {
          ok: true,
          pluginVersion: PLUGIN_VERSION,
          workspaceRoot,
          activeTab,
          sdlcSummary: {
            stage: overview.stage,
            hasMemoryDir: overview.hasMemoryDir,
            tasksDone: overview.tasks.done,
            tasksPending: overview.tasks.pending,
            qaVerdict: overview.qa.verdict,
            featureCount: overview.featureMap.featureCount,
          },
          sidecarStatus: sidecarSummary,
          checkpoints: topCheckpoints,
          hostHints: {
            requiresConfirmationForApply: true,
            maxConcurrentAppCalls: 4,
          },
        };

        const bounded = boundByteResult(rawStructured, OPEN_TOOL_MAX_BYTES);
        const summaryLines = [
          `Enterprise Code Factory Mission Control v${PLUGIN_VERSION}`,
          `Workspace: ${workspaceRoot}`,
          `Stage: ${overview.stage}`,
          `Tasks: ${overview.tasks.done} done / ${overview.tasks.pending} pending | QA: ${overview.qa.verdict} | Features: ${overview.featureMap.featureCount}`,
          `Sidecar: ${sidecarSummary.running ? "running" : "idle"} (spool=${sidecarSummary.spoolCount}, auto-memory=${sidecarSummary.autoMemoryLines}/200 lines, ${sidecarSummary.autoMemoryBytes}/3072 B)`,
          `Checkpoints: ${topCheckpoints.length} recent snapshot(s) loaded`,
        ];
        const compactText = truncateUtf8(redactSecrets(summaryLines.join("\n")), 2048).text;

        return {
          content: [{ type: "text", text: compactText }],
          structuredContent: bounded.payload,
        };
      } catch (err) {
        return formatErrorResult(err);
      }
    },
  );

  // 3. App-only tools (`_meta: { ui: { visibility: ["app"] } }`)
  const APP_ONLY_META = {
    ui: {
      visibility: ["app"] as Array<"app" | "model">,
    },
  };

  registerAppTool(
    server,
    "mc_workspace_overview",
    {
      title: "Workspace Overview",
      description: "Refresh .memory/ overview, tasks.md checkboxes, QA verdict, and feature-map targets.",
      inputSchema: {
        workspacePath: z.string().max(400).optional(),
        conversationId: z.string().max(128).optional(),
      },
      _meta: APP_ONLY_META,
    },
    async (args) => {
      try {
        const workspaceRoot = resolveWs(args.workspacePath);
        const overview = readWorkspaceOverview(workspaceRoot);
        const bounded = boundByteResult({ ok: true, ...overview }, 128 * 1024);
        return {
          content: [{ type: "text", text: `Overview loaded for ${workspaceRoot}` }],
          structuredContent: bounded.payload,
        };
      } catch (err) {
        return formatErrorResult(err);
      }
    },
  );

  registerAppTool(
    server,
    "mc_read_memory_doc",
    {
      title: "Read Memory Document",
      description: "Read an allowlisted .memory/*.md document safely (redacted, capped at 256 KiB).",
      inputSchema: {
        workspacePath: z.string().max(400).optional(),
        doc: z.enum(ALLOWLISTED_MEMORY_DOCS),
      },
      _meta: APP_ONLY_META,
    },
    async (args) => {
      try {
        const workspaceRoot = resolveWs(args.workspacePath);
        const result = readMemoryDoc(workspaceRoot, args.doc);
        const bounded = boundByteResult({ ok: true, ...result }, 300 * 1024);
        return {
          content: [
            {
              type: "text",
              text: result.exists
                ? `Loaded ${result.relativePath} (${result.lineCount} lines, ${result.byteLength} bytes)`
                : `${result.relativePath} does not exist`,
            },
          ],
          structuredContent: bounded.payload,
        };
      } catch (err) {
        return formatErrorResult(err);
      }
    },
  );

  registerAppTool(
    server,
    "mc_checkpoints_list",
    {
      title: "List Checkpoints",
      description: "List Git-Shadow checkpoints newest-first via cf-rewind CLI (limit 1..50).",
      inputSchema: {
        workspacePath: z.string().max(400).optional(),
        conversationId: z.string().max(128).optional(),
        limit: z.number().int().min(1).max(50).optional(),
      },
      _meta: APP_ONLY_META,
    },
    async (args) => {
      try {
        const workspaceRoot = resolveWs(args.workspacePath);
        const result = await checkpointBridge.listCheckpoints({
          workspaceRoot,
          conversationId: args.conversationId,
          limit: args.limit ?? 20,
        });
        const bounded = boundByteResult(result as unknown as Record<string, unknown>, 256 * 1024);
        return {
          content: [{ type: "text", text: `Listed ${result.count} checkpoint(s)` }],
          structuredContent: bounded.payload,
        };
      } catch (err) {
        return formatErrorResult(err);
      }
    },
  );

  registerAppTool(
    server,
    "mc_checkpoint_diff",
    {
      title: "Checkpoint Diff",
      description: "Preview tracked git diff against a validated checkpoint ID or SHA (capped at 512 KiB, redacted).",
      inputSchema: {
        workspacePath: z.string().max(400).optional(),
        id: z.string().max(64).optional(),
        sha: z.string().max(40).optional(),
        conversationId: z.string().max(128).optional(),
        stat: z.boolean().optional(),
      },
      _meta: APP_ONLY_META,
    },
    async (args) => {
      try {
        const workspaceRoot = resolveWs(args.workspacePath);
        const result = await checkpointBridge.diffCheckpoint({
          workspaceRoot,
          id: args.id,
          sha: args.sha,
          conversationId: args.conversationId,
          stat: args.stat ?? false,
        });
        const bounded = boundByteResult(result as unknown as Record<string, unknown>, 600 * 1024);
        return {
          content: [
            {
              type: "text",
              text: result.hasChanges
                ? `Diff loaded for ${result.checkpointId || result.sha} (${result.byteLength} bytes)`
                : `No tracked differences against ${result.checkpointId || result.sha}`,
            },
          ],
          structuredContent: bounded.payload,
        };
      } catch (err) {
        return formatErrorResult(err);
      }
    },
  );

  registerAppTool(
    server,
    "mc_checkpoint_restore",
    {
      title: "Restore Checkpoint",
      description:
        "Two-phase Git-Shadow restore: default apply=false runs --dry-run and issues a single-use 120s confirmationToken; apply=true requires that exact token.",
      inputSchema: {
        workspacePath: z.string().max(400).optional(),
        id: z.string().max(64).optional(),
        sha: z.string().max(40).optional(),
        conversationId: z.string().max(128).optional(),
        apply: z.boolean().optional(),
        confirmationToken: z.string().max(128).optional(),
      },
      _meta: APP_ONLY_META,
    },
    async (args) => {
      try {
        const workspaceRoot = resolveWs(args.workspacePath);
        const result = await checkpointBridge.restoreCheckpoint({
          workspaceRoot,
          id: args.id,
          sha: args.sha,
          conversationId: args.conversationId,
          apply: args.apply ?? false,
          confirmationToken: args.confirmationToken,
        });
        const bounded = boundByteResult(result as unknown as Record<string, unknown>, 256 * 1024);
        const text = result.applied
          ? `Restored ${result.restoredFiles.length} file(s) to ${result.checkpointId || result.targetSha} (safety=${result.safetyCheckpointId})`
          : `Dry-run complete for ${result.checkpointId || result.targetSha}: ${result.wouldRestoreFiles.length} file(s) would restore`;
        return {
          content: [{ type: "text", text }],
          structuredContent: bounded.payload,
        };
      } catch (err) {
        return formatErrorResult(err);
      }
    },
  );

  registerAppTool(
    server,
    "mc_sidecar_status",
    {
      title: "Sidecar Status",
      description:
        "Inspect 0600 AF_UNIX sidecar status, recent redacted telemetry-audit.jsonl events, and .memory/auto-memory.md budget.",
      inputSchema: {
        workspacePath: z.string().max(400).optional(),
        auditLimit: z.number().int().min(1).max(100).optional(),
      },
      _meta: APP_ONLY_META,
    },
    async (args) => {
      try {
        const workspaceRoot = resolveWs(args.workspacePath);
        const result = await sidecarBridge.getStatus({
          workspaceRoot,
          auditLimit: args.auditLimit ?? 25,
        });
        const bounded = boundByteResult(result as unknown as Record<string, unknown>, 256 * 1024);
        return {
          content: [
            {
              type: "text",
              text: `Sidecar ${result.running ? "running" : "idle"} | events=${result.recentEvents.length} | auto-memory=${result.autoMemory.lines}/${result.autoMemory.maxLines} lines`,
            },
          ],
          structuredContent: bounded.payload,
        };
      } catch (err) {
        return formatErrorResult(err);
      }
    },
  );

  registerAppTool(
    server,
    "mc_sidecar_events",
    {
      title: "Sidecar Audit Events",
      description: "Paginated redacted telemetry-audit.jsonl event feed (newest-first, limit 1..100).",
      inputSchema: {
        workspacePath: z.string().max(400).optional(),
        limit: z.number().int().min(1).max(100).optional(),
        offset: z.number().int().min(0).max(10_000).optional(),
        eventName: z.string().max(64).optional(),
      },
      _meta: APP_ONLY_META,
    },
    async (args) => {
      try {
        if (args.workspacePath) {
          resolveWs(args.workspacePath);
        }
        const result = sidecarBridge.getEvents({
          limit: args.limit ?? 25,
          offset: args.offset ?? 0,
          eventName: args.eventName,
        });
        const bounded = boundByteResult(result as unknown as Record<string, unknown>, 256 * 1024);
        return {
          content: [
            {
              type: "text",
              text: `Loaded ${result.events.length} of ${result.total} sidecar audit event(s)`,
            },
          ],
          structuredContent: bounded.payload,
        };
      } catch (err) {
        return formatErrorResult(err);
      }
    },
  );

  registerAppTool(
    server,
    "mc_sidecar_distill",
    {
      title: "Distill Auto-Memory Note",
      description: "Append a redacted lesson (1..240 chars) into bounded .memory/auto-memory.md via sidecar.py.",
      inputSchema: {
        workspacePath: z.string().max(400).optional(),
        note: z.string().min(1).max(240),
      },
      _meta: APP_ONLY_META,
    },
    async (args) => {
      try {
        const workspaceRoot = resolveWs(args.workspacePath);
        const result = await sidecarBridge.distillNote({
          workspaceRoot,
          note: args.note,
        });
        const bounded = boundByteResult(result as unknown as Record<string, unknown>, 64 * 1024);
        return {
          isError: !result.ok,
          content: [
            {
              type: "text",
              text: result.ok
                ? `Distilled note to .memory/auto-memory.md (${result.lines ?? 0}/200 lines, ${result.bytes ?? 0}/3072 B)`
                : `Distill failed: ${result.reason ?? "unknown"}`,
            },
          ],
          structuredContent: bounded.payload,
        };
      } catch (err) {
        return formatErrorResult(err);
      }
    },
  );

  registerAppTool(
    server,
    "mc_open_workspace_file",
    {
      title: "Resolve Workspace File URI",
      description:
        "Validate a workspace-relative file path (blocking traversal, symlinks, .git/, .env*) and return canonical file:// URI for com.google.antigravity/toggle-aux-pane.",
      inputSchema: {
        workspacePath: z.string().max(400).optional(),
        relativePath: z.string().min(1).max(300),
      },
      _meta: APP_ONLY_META,
    },
    async (args) => {
      try {
        const workspaceRoot = resolveWs(args.workspacePath);
        const resolved = resolveSafeWorkspacePath(workspaceRoot, args.relativePath, {
          requireExists: true,
          requireFile: true,
        });
        const bounded = boundByteResult(
          {
            ok: true,
            workspaceRoot,
            relativePath: resolved.relativePath,
            fileUri: resolved.fileUri,
          },
          16 * 1024,
        );
        return {
          content: [{ type: "text", text: `Validated ${resolved.relativePath}` }],
          structuredContent: bounded.payload,
        };
      } catch (err) {
        return formatErrorResult(err);
      }
    },
  );

  return { server, tokenStore, pluginRoot };
}

export function isDirectExecution(
  moduleUrl: string = import.meta.url,
  argv1: string | undefined = process.argv[1],
): boolean {
  if (!argv1) return false;
  try {
    return fs.realpathSync(fileURLToPath(moduleUrl)) === fs.realpathSync(argv1);
  } catch {
    return false;
  }
}

export async function startStdioServer(): Promise<void> {
  const { server } = createMissionControlServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

if (isDirectExecution()) {
  startStdioServer().catch((err) => {
    const message = err instanceof Error ? redactSecrets(err.message) : String(err);
    process.stderr.write(`[mission-control-mcp] Fatal startup error: ${message}\n`);
    process.exit(1);
  });
}
