import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, describe, expect, it } from "vitest";
import type { PythonRunner } from "../src/checkpoint-bridge.js";
import { OPEN_TOOL_MAX_BYTES } from "../src/redaction.js";
import { APP_RESOURCE_URI, PLUGIN_VERSION, createMissionControlServer } from "../src/server.js";
import {
  MAX_CONCURRENT_APP_CALLS,
  createConcurrencyQueue,
  detectSurfaceCapabilities,
  isMethodNotFoundError,
} from "../src/ui/concurrency.js";
import { resolveMissionControlRoot, resolvePluginRoot } from "../src/workspace-guard.js";

const tempDirs: string[] = [];

function makeSampleWorkspace(): string {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), "cf-mc-srv-"));
  tempDirs.push(ws);
  const mem = path.join(ws, ".memory");
  fs.mkdirSync(mem, { recursive: true });

  const fakeSecret = "sk-" + "ant-" + "abcdefghijklmnopqrstuvwx";
  fs.writeFileSync(
    path.join(mem, "handover.md"),
    [
      "# Session Handover Record",
      "**Timestamp:** 2026-12-06 17:00 UTC",
      "**Git Branch & Commit:** `main` (`abc1234`)",
      "## 1. Executive Summary",
      `Mission Control test workspace with synthetic secret ${fakeSecret}.`,
    ].join("\n"),
  );
  fs.writeFileSync(
    path.join(mem, "tasks.md"),
    [
      "# Active Milestone Tasks",
      "## In Progress",
      "- [ ] Build Mission Control",
      "## Completed",
      "- [x] Lock Phase 3 Spec",
      "- [x] Audit dependencies",
    ].join("\n"),
  );
  fs.writeFileSync(
    path.join(mem, "qa-report.md"),
    "# QA Report\n**Verdict:** SHIP\nAll automated checks passed.\n",
  );
  fs.writeFileSync(
    path.join(mem, "feature-map.md"),
    [
      "# Feature Map",
      "### 1. Home (`home`)",
      "```json feature-map",
      JSON.stringify({
        baseUrl: "http://localhost:3000",
        targets: [{ feature: "home", route: "/", expectedStatus: 200, selectors: ["#main", "#hero"] }],
      }),
      "```",
    ].join("\n"),
  );
  fs.writeFileSync(path.join(ws, ".env"), "PRIVATE_KEY=do-not-read\n");
  fs.writeFileSync(path.join(ws, "README.md"), "# Sample\n");
  return ws;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("MCP Server protocol, CSP bundle & tool contracts", () => {
  it("exposes single-file CSP-clean UI resource, entrypoints, and visibility:['app'] tools", async () => {
    const ws = makeSampleWorkspace();
    const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), "cf-mc-state-"));
    tempDirs.push(stateDir);
    fs.chmodSync(stateDir, 0o700);

    const mockSha = "11223344556677889900aabbccddeeff00112233";
    const mockRunner: PythonRunner = async (scriptPath, args) => {
      if (scriptPath.endsWith("rewind.py")) {
        if (args[0] === "list") {
          return {
            exitCode: 0,
            stderr: "",
            timedOut: false,
            stdout: JSON.stringify({
              ok: true,
              command: "list",
              count: 1,
              limit: 10,
              checkpoints: [
                {
                  checkpointId: "chk-01",
                  conversationId: "conv-1",
                  kind: "pre-turn",
                  turnEpoch: 1,
                  stepIdx: 2,
                  timestamp: 1700000000,
                  branch: "main",
                  headSha: mockSha,
                  snapshotSha: mockSha,
                  snapshotType: "stash-create",
                  toolName: "edit_file",
                  targetSummary: "src/server.ts",
                  untrackedCount: 0,
                },
              ],
            }),
          };
        }
        if (args[0] === "restore" && args.includes("--dry-run")) {
          return {
            exitCode: 0,
            stderr: "",
            timedOut: false,
            stdout: JSON.stringify({
              ok: true,
              command: "restore",
              mode: "dry-run",
              applied: false,
              targetSha: mockSha,
              checkpointId: "chk-01",
              wouldRestoreFiles: ["README.md"],
              untouchedFiles: [],
            }),
          };
        }
        if (args[0] === "restore" && args.includes("--apply")) {
          return {
            exitCode: 0,
            stderr: "",
            timedOut: false,
            stdout: JSON.stringify({
              ok: true,
              command: "restore",
              mode: "apply",
              applied: true,
              targetSha: mockSha,
              checkpointId: "chk-01",
              safetyCheckpointId: "chk-safety-abc12345",
              safetySnapshotSha: mockSha,
              safetySnapshotType: "stash-create",
              restoredFiles: ["README.md"],
              untouchedFiles: [],
            }),
          };
        }
      }
      if (scriptPath.endsWith("sidecar.py") && args[0] === "status") {
        return {
          exitCode: 0,
          stderr: "",
          timedOut: false,
          stdout: JSON.stringify({
            running: true,
            pid: 4242,
            socketPath: path.join(stateDir, "cf-sidecar.sock"),
            spoolCount: 0,
            auditBytes: 128,
          }),
        };
      }
      return { exitCode: 0, stderr: "", timedOut: false, stdout: JSON.stringify({ ok: true }) };
    };

    const { server } = createMissionControlServer({
      pluginRoot: resolvePluginRoot(),
      defaultWorkspaceRoot: ws,
      env: { ...process.env, PLUGIN_DATA: stateDir },
      pythonRunner: mockRunner,
    });

    const client = new Client({ name: "test-host", version: "1.0.0" });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

    try {
      // 1. Verify UI resource contract & single-file CSP invariants
      const resources = await client.listResources();
      const uiRes = resources.resources.find((r) => r.uri === APP_RESOURCE_URI);
      expect(uiRes).toBeDefined();
      expect(uiRes?.mimeType).toBe(RESOURCE_MIME_TYPE);

      const readRes = await client.readResource({ uri: APP_RESOURCE_URI });
      const first = readRes.contents[0];
      expect(first && "text" in first).toBe(true);
      const html = first && "text" in first ? first.text : "";
      const htmlBytes = Buffer.byteLength(html, "utf8");
      expect(htmlBytes).toBeGreaterThan(1_000);
      expect(htmlBytes).toBeLessThan(500 * 1024); // < 500 KiB target (< 1 MiB hard cap)
      expect(html).not.toMatch(/<script[^>]+src=/i);
      expect(html).not.toMatch(/<link\b/i);
      expect(html).not.toMatch(/\bfetch\s*\(/i);
      expect(html).not.toMatch(/\bXMLHttpRequest\b/i);
      expect(html).not.toMatch(/\bnew\s+WebSocket\b/i);

      const metaUi = (first?._meta as { ui?: { csp?: Record<string, string[]> } } | undefined)?.ui;
      expect(metaUi?.csp).toEqual({
        connectDomains: [],
        resourceDomains: [],
        frameDomains: [],
        baseUriDomains: [],
      });

      // 2. Verify tools/list metadata
      const listed = await client.listTools();
      const openTool = listed.tools.find((t) => t.name === "open_mission_control");
      expect(openTool).toBeDefined();
      const openMeta = openTool?._meta as Record<string, unknown>;
      expect((openMeta?.ui as { resourceUri?: string })?.resourceUri).toBe(APP_RESOURCE_URI);
      expect(openMeta?.["com.google.antigravity/ui"]).toEqual({
        entrypoints: [
          { type: "aux_pane", title: "Mission Control" },
          { type: "global", title: "Mission Control" },
        ],
      });

      const appOnlyNames = [
        "mc_workspace_overview",
        "mc_read_memory_doc",
        "mc_checkpoints_list",
        "mc_checkpoint_diff",
        "mc_checkpoint_restore",
        "mc_sidecar_status",
        "mc_sidecar_events",
        "mc_sidecar_distill",
        "mc_open_workspace_file",
      ];
      for (const name of appOnlyNames) {
        const t = listed.tools.find((tool) => tool.name === name);
        expect(t, `missing app-only tool ${name}`).toBeDefined();
        const vis = (t?._meta as { ui?: { visibility?: string[] } } | undefined)?.ui?.visibility;
        expect(vis).toEqual(["app"]);
      }

      // 3. Call open_mission_control({}) with empty arguments
      const openResult = await client.callTool({ name: "open_mission_control", arguments: {} });
      expect(openResult.isError).not.toBe(true);
      const structured = openResult.structuredContent as Record<string, unknown>;
      expect(structured.pluginVersion).toBe(PLUGIN_VERSION);
      expect(Buffer.byteLength(JSON.stringify(structured), "utf8")).toBeLessThanOrEqual(
        OPEN_TOOL_MAX_BYTES,
      );
      expect(JSON.stringify(openResult)).not.toContain("abcdefghijklmnopqrstuvwx");

      // 4. Read allowlisted .memory/handover.md (redacted) & verify non-allowlisted doc fails
      const docRes = await client.callTool({
        name: "mc_read_memory_doc",
        arguments: { doc: "handover.md" },
      });
      const docStructured = docRes.structuredContent as { content: string };
      expect(docStructured.content).toContain("[REDACTED_SECRET]");
      expect(docStructured.content).not.toContain("abcdefghijklmnopqrstuvwx");

      const badDoc = await client.callTool({
        name: "mc_read_memory_doc",
        arguments: { doc: "../.env" },
      });
      expect(badDoc.isError).toBe(true);

      // 5. mc_open_workspace_file blocks .env & traversal, allows README.md
      const okFile = await client.callTool({
        name: "mc_open_workspace_file",
        arguments: { relativePath: "README.md" },
      });
      expect(okFile.isError).not.toBe(true);
      expect((okFile.structuredContent as { fileUri: string }).fileUri.startsWith("file://")).toBe(true);

      const blockedEnv = await client.callTool({
        name: "mc_open_workspace_file",
        arguments: { relativePath: ".env" },
      });
      expect(blockedEnv.isError).toBe(true);

      // 6. Two-phase mc_checkpoint_restore over MCP protocol
      const blockedApply = await client.callTool({
        name: "mc_checkpoint_restore",
        arguments: { id: "chk-01", apply: true },
      });
      expect(blockedApply.isError).toBe(true);

      const dryRes = await client.callTool({
        name: "mc_checkpoint_restore",
        arguments: { id: "chk-01", apply: false },
      });
      expect(dryRes.isError).not.toBe(true);
      const token = (dryRes.structuredContent as { confirmationToken: string }).confirmationToken;
      expect(typeof token).toBe("string");

      const applyRes = await client.callTool({
        name: "mc_checkpoint_restore",
        arguments: { id: "chk-01", apply: true, confirmationToken: token },
      });
      expect(applyRes.isError).not.toBe(true);
      expect((applyRes.structuredContent as { safetyCheckpointId: string }).safetyCheckpointId).toBe(
        "chk-safety-abc12345",
      );

      // Token replay rejected
      const replayRes = await client.callTool({
        name: "mc_checkpoint_restore",
        arguments: { id: "chk-01", apply: true, confirmationToken: token },
      });
      expect(replayRes.isError).toBe(true);

      // 7. Sidecar status & events
      const scRes = await client.callTool({ name: "mc_sidecar_status", arguments: {} });
      expect(scRes.isError).not.toBe(true);
      expect((scRes.structuredContent as { running: boolean }).running).toBe(true);

      const evRes = await client.callTool({
        name: "mc_sidecar_events",
        arguments: { limit: 10, offset: 0 },
      });
      expect(evRes.isError).not.toBe(true);
    } finally {
      await client.close();
      await server.close();
    }
  });

  it("launches bundled dist/server.mjs over stdio and answers JSON-RPC initialize", async () => {
    const mcRoot = resolveMissionControlRoot();
    const serverEntry = path.join(mcRoot, "dist", "server.mjs");
    expect(fs.existsSync(serverEntry)).toBe(true);

    const response = await new Promise<Record<string, unknown>>((resolve, reject) => {
      const child = spawn("node", [serverEntry], {
        cwd: resolvePluginRoot(),
        shell: false,
        stdio: ["pipe", "pipe", "pipe"],
      });

      let stdout = "";
      let stderr = "";
      const timer = setTimeout(() => {
        child.kill("SIGKILL");
        reject(new Error(`dist/server.mjs initialize timed out. stderr=${stderr}`));
      }, 4000);

      child.stderr?.on("data", (chunk: Uint8Array | string) => {
        stderr += typeof chunk === "string" ? chunk : Buffer.concat([chunk]).toString("utf8");
      });

      child.stdout?.on("data", (chunk: Uint8Array | string) => {
        stdout += typeof chunk === "string" ? chunk : Buffer.concat([chunk]).toString("utf8");
        const nl = stdout.indexOf("\n");
        if (nl !== -1) {
          clearTimeout(timer);
          child.kill("SIGTERM");
          try {
            resolve(JSON.parse(stdout.slice(0, nl)) as Record<string, unknown>);
          } catch (err) {
            reject(err);
          }
        }
      });

      const initMsg =
        JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: {
            protocolVersion: "2025-11-25",
            capabilities: {},
            clientInfo: { name: "stdio-smoke", version: "1.0.0" },
          },
        }) + "\n";
      (child as unknown as { stdin: { write(s: string): void } }).stdin.write(initMsg);
    });

    const result = response.result as {
      serverInfo?: { name?: string; version?: string };
      capabilities?: { resources?: unknown; tools?: unknown };
    };
    expect(result?.serverInfo?.version).toBe(PLUGIN_VERSION);
    expect(result?.capabilities?.resources).toBeDefined();
    expect(result?.capabilities?.tools).toBeDefined();
  });
});

describe("UI concurrency limiter & capability detection", () => {
  it("caps in-flight calls strictly at <= 4 across 12 concurrent tasks including failures", async () => {
    const q = createConcurrencyQueue(MAX_CONCURRENT_APP_CALLS);
    const tasks = Array.from({ length: 12 }, (_, idx) =>
      q
        .run(async () => {
          expect(q.getInFlight()).toBeLessThanOrEqual(4);
          await new Promise((r) => setTimeout(r, 10));
          if (idx === 5) throw new Error("simulated failure");
          return idx;
        })
        .catch((err: Error) => err.message),
    );

    const results = await Promise.all(tasks);
    expect(results).toHaveLength(12);
    expect(results[5]).toBe("simulated failure");
    expect(q.getPeakInFlight()).toBe(4);
    expect(q.getInFlight()).toBe(0);
    expect(q.getQueued()).toBe(0);
  });

  it("gates message & updateModelContext off in global view and detects -32601", () => {
    const globalCaps = detectSurfaceCapabilities({ serverTools: {} });
    expect(globalCaps.canCallServerTools).toBe(true);
    expect(globalCaps.canSendMessage).toBe(false);
    expect(globalCaps.canUpdateModelContext).toBe(false);

    const auxCaps = detectSurfaceCapabilities({
      serverTools: {},
      message: { text: {} },
      updateModelContext: { text: {} },
      openLinks: {},
    });
    expect(auxCaps.canSendMessage).toBe(true);
    expect(auxCaps.canUpdateModelContext).toBe(true);
    expect(auxCaps.canOpenLinks).toBe(true);

    expect(isMethodNotFoundError({ code: -32601 })).toBe(true);
    expect(isMethodNotFoundError(new Error("RPC error -32601: Method not found"))).toBe(true);
    expect(isMethodNotFoundError(new Error("other error"))).toBe(false);
  });
});
