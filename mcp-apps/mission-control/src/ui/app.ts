import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from "@modelcontextprotocol/ext-apps";
import { z } from "zod";
import {
  MAX_CONCURRENT_APP_CALLS,
  createConcurrencyQueue,
  detectSurfaceCapabilities,
  isMethodNotFoundError,
  type SurfaceCapabilities,
} from "./concurrency.js";

type TabId = "overview" | "qa" | "checkpoints" | "telemetry";

interface OpenToolPayload {
  pluginVersion?: string;
  workspaceRoot?: string;
  activeTab?: TabId;
  sdlcSummary?: {
    stage: string;
    hasMemoryDir: boolean;
    tasksDone: number;
    tasksPending: number;
    qaVerdict: string;
    featureCount: number;
  };
  sidecarStatus?: {
    running: boolean;
    spoolCount: number;
    auditBytes: number;
    autoMemoryLines: number;
    autoMemoryBytes: number;
    autoMemoryWithinBudget: boolean;
  };
  checkpoints?: Array<{
    checkpointId: string;
    kind: string;
    snapshotType: string;
    snapshotSha: string;
    timestamp: number;
    branch: string;
    targetSummary: string;
  }>;
}

interface WorkspaceOverviewData {
  workspaceRoot: string;
  hasMemoryDir: boolean;
  stage: string;
  handover: { exists: boolean; timestamp: string; branch: string; excerpt: string };
  tasks: {
    done: number;
    pending: number;
    total: number;
    items: Array<{ text: string; done: boolean; section: string }>;
  };
  qa: { exists: boolean; verdict: "SHIP" | "BLOCK" | "UNKNOWN"; summary: string };
  featureMap: {
    exists: boolean;
    featureCount: number;
    baseUrl: string;
    routes: string[];
    targets: Array<{ feature: string; route: string; expectedStatus?: number; selectorCount: number }>;
  };
  autoMemory: {
    exists: boolean;
    lines: number;
    maxLines: number;
    bytes: number;
    maxBytes: number;
    withinBudget: boolean;
    lineUtilizationPct: number;
    byteUtilizationPct: number;
  };
  availableDocs: Array<{
    doc: string;
    relativePath: string;
    exists: boolean;
    bytes: number;
    lines: number;
  }>;
}

interface CheckpointRecord {
  checkpointId: string;
  conversationId?: string;
  kind: string;
  snapshotType: string;
  snapshotSha: string;
  timestamp: number;
  branch: string;
  targetSummary: string;
}

interface DryRunPlan {
  targetSha: string;
  checkpointId: string;
  wouldRestoreFiles: string[];
  untouchedFiles: string[];
  confirmationToken: string;
  expiresAt: string;
  ttlSeconds: number;
}

interface SidecarStatusData {
  running: boolean;
  pid: number | null;
  socketPath: string | null;
  spoolCount: number;
  auditBytes: number;
  stateRootSource: string;
  stateRootSafe: boolean;
  warning?: string;
  autoMemory: WorkspaceOverviewData["autoMemory"];
  recentEvents: Array<{
    timestamp: number;
    eventType: string;
    eventName: string;
    hook: string;
    toolName: string;
    status: string;
    summary: string;
  }>;
}

const ToggleAuxPaneResultSchema = z.object({ isError: z.boolean().optional() }).passthrough();

const queue = createConcurrencyQueue(MAX_CONCURRENT_APP_CALLS);
const app = new App({ name: "Code Factory Mission Control", version: "3.2.0" }, {});

const state = {
  connected: false,
  capabilities: {
    canCallServerTools: false,
    canSendMessage: false,
    canUpdateModelContext: false,
    canOpenLinks: false,
  } as SurfaceCapabilities,
  auxPaneFileOpenSupported: true,
  pluginVersion: "3.2.0",
  workspaceRoot: "",
  activeTab: "overview" as TabId,
  initialSummary: null as OpenToolPayload | null,
  overview: null as WorkspaceOverviewData | null,
  overviewLoading: false,
  overviewError: null as string | null,
  selectedDoc: "handover.md",
  docContent: null as { doc: string; content: string; truncated: boolean; exists: boolean } | null,
  docLoading: false,
  checkpoints: [] as CheckpointRecord[],
  checkpointsLoading: false,
  checkpointsError: null as string | null,
  selectedDiff: null as { checkpointId: string; sha: string; diff: string; stat: boolean; truncated: boolean } | null,
  diffStatOnly: true,
  dryRunPlan: null as DryRunPlan | null,
  lastRestoreOutcome: null as { safetyCheckpointId: string; restoredFiles: string[]; untouchedFiles: string[] } | null,
  sidecar: null as SidecarStatusData | null,
  sidecarLoading: false,
  sidecarError: null as string | null,
  eventFilter: "",
};

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs?: Record<string, string>,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      node.setAttribute(k, v);
    }
  }
  if (text !== undefined) {
    node.textContent = text;
  }
  return node;
}

function clearNode(node: HTMLElement): void {
  while (node.firstChild) {
    node.removeChild(node.firstChild);
  }
}

function showNotice(text: string, variant: "info" | "success" | "warning" | "error" = "info"): void {
  const box = document.getElementById("mc-notice");
  const label = document.getElementById("mc-notice-text");
  if (!box || !label) return;
  box.className = `mc-notice${variant !== "info" ? ` mc-notice--${variant}` : ""}`;
  label.textContent = text;
}

function hideNotice(): void {
  const box = document.getElementById("mc-notice");
  if (box) box.classList.add("mc-hidden");
}

function formatTs(ts: number): string {
  if (!ts || !Number.isFinite(ts)) return "-";
  try {
    return new Date(ts * 1000).toISOString().replace("T", " ").replace(/\.\d{3}Z$/, "Z");
  } catch {
    return "-";
  }
}

async function callTool<T extends Record<string, unknown>>(
  name: string,
  args: Record<string, unknown> = {},
): Promise<T> {
  return queue.run(async () => {
    const result = await app.callServerTool({
      name,
      arguments: state.workspaceRoot ? { workspacePath: state.workspaceRoot, ...args } : args,
    });
    const structured = (result.structuredContent ?? {}) as Record<string, unknown>;
    if (result.isError || structured.ok === false) {
      const msg =
        (typeof structured.error === "string" && structured.error) ||
        (Array.isArray(result.content) &&
          result.content[0] &&
          result.content[0].type === "text" &&
          result.content[0].text) ||
        `Tool ${name} returned an error.`;
      throw new Error(msg);
    }
    return structured as T;
  });
}

async function openFileInAuxPane(relativePath: string): Promise<void> {
  if (!state.auxPaneFileOpenSupported) {
    showNotice("Side-pane file view is unavailable on this surface (global view).", "warning");
    return;
  }
  try {
    const validated = await callTool<{ fileUri: string; relativePath: string }>(
      "mc_open_workspace_file",
      { relativePath },
    );
    const toggleReq = {
      method: "com.google.antigravity/toggle-aux-pane",
      params: { tabType: "fileView", uri: validated.fileUri },
    } as unknown as Parameters<typeof app.request>[0];
    const res = await app.request(toggleReq, ToggleAuxPaneResultSchema);
    if (res?.isError) {
      state.auxPaneFileOpenSupported = false;
      showNotice("Host has no side pane on this view (global view); file preview stays inline.", "warning");
      renderActiveTab();
      return;
    }
    showNotice(`Opened ${validated.relativePath} in side pane.`, "success");
  } catch (err) {
    if (isMethodNotFoundError(err)) {
      state.auxPaneFileOpenSupported = false;
      showNotice("This host does not support com.google.antigravity/toggle-aux-pane.", "warning");
      renderActiveTab();
      return;
    }
    showNotice(err instanceof Error ? err.message : "Failed to open file.", "error");
  }
}

function updateHeader(): void {
  const versionBadge = document.getElementById("mc-version-badge");
  const surfaceBadge = document.getElementById("mc-surface-badge");
  const wsPath = document.getElementById("mc-workspace-path");
  const sendBtn = document.getElementById("btn-send-summary");
  const attachBtn = document.getElementById("btn-attach-qa");

  if (versionBadge) versionBadge.textContent = `v${state.pluginVersion}`;
  if (wsPath) wsPath.textContent = state.workspaceRoot || "Waiting for workspace context…";

  if (surfaceBadge) {
    if (!state.connected) {
      surfaceBadge.textContent = "Connecting…";
      surfaceBadge.className = "mc-badge";
    } else if (state.capabilities.canSendMessage) {
      surfaceBadge.textContent = "Aux Pane / Conversation";
      surfaceBadge.className = "mc-badge mc-badge--success";
    } else {
      surfaceBadge.textContent = "Global View (Read-Focused)";
      surfaceBadge.className = "mc-badge mc-badge--info";
    }
  }

  if (sendBtn) {
    sendBtn.classList.toggle("mc-hidden", !state.capabilities.canSendMessage);
  }
  if (attachBtn) {
    attachBtn.classList.toggle("mc-hidden", !state.capabilities.canUpdateModelContext);
  }
}

function setActiveTab(tab: TabId): void {
  state.activeTab = tab;
  const tabs: TabId[] = ["overview", "qa", "checkpoints", "telemetry"];
  for (const t of tabs) {
    const btn = document.getElementById(`tab-${t}`);
    const panel = document.getElementById(`panel-${t}`);
    const active = t === tab;
    btn?.setAttribute("aria-selected", active ? "true" : "false");
    panel?.classList.toggle("mc-hidden", !active);
  }
  renderActiveTab();
  void ensureTabDataLoaded(tab);
}

async function ensureTabDataLoaded(tab: TabId): Promise<void> {
  if (!state.connected || !state.capabilities.canCallServerTools) return;
  if ((tab === "overview" || tab === "qa") && !state.overview && !state.overviewLoading) {
    await loadOverview();
  }
  if (tab === "checkpoints" && state.checkpoints.length === 0 && !state.checkpointsLoading) {
    await loadCheckpoints();
  }
  if (tab === "telemetry" && !state.sidecar && !state.sidecarLoading) {
    await loadSidecar();
  }
}

async function loadOverview(): Promise<void> {
  if (state.overviewLoading) return;
  state.overviewLoading = true;
  state.overviewError = null;
  renderActiveTab();
  try {
    const data = await callTool<WorkspaceOverviewData & Record<string, unknown>>("mc_workspace_overview");
    state.overview = data;
    if (data.workspaceRoot) state.workspaceRoot = data.workspaceRoot;
    updateHeader();
  } catch (err) {
    state.overviewError = err instanceof Error ? err.message : "Failed to load workspace overview.";
  } finally {
    state.overviewLoading = false;
    renderActiveTab();
  }
}

async function loadMemoryDoc(doc: string): Promise<void> {
  state.selectedDoc = doc;
  state.docLoading = true;
  renderActiveTab();
  try {
    const res = await callTool<{ doc: string; content: string; truncated: boolean; exists: boolean }>(
      "mc_read_memory_doc",
      { doc },
    );
    state.docContent = res;
  } catch (err) {
    showNotice(err instanceof Error ? err.message : "Unable to read memory document.", "error");
  } finally {
    state.docLoading = false;
    renderActiveTab();
  }
}

async function loadCheckpoints(): Promise<void> {
  state.checkpointsLoading = true;
  state.checkpointsError = null;
  renderActiveTab();
  try {
    const res = await callTool<{ checkpoints: CheckpointRecord[] }>("mc_checkpoints_list", { limit: 25 });
    state.checkpoints = Array.isArray(res.checkpoints) ? res.checkpoints : [];
  } catch (err) {
    state.checkpointsError = err instanceof Error ? err.message : "Failed to list checkpoints.";
  } finally {
    state.checkpointsLoading = false;
    renderActiveTab();
  }
}

async function loadCheckpointDiff(checkpointId: string, sha: string): Promise<void> {
  try {
    const args: Record<string, unknown> = { stat: state.diffStatOnly };
    if (checkpointId) args.id = checkpointId;
    else if (sha) args.sha = sha;
    const res = await callTool<{
      checkpointId: string;
      sha: string;
      diff: string;
      stat: boolean;
      truncated: boolean;
    }>("mc_checkpoint_diff", args);
    state.selectedDiff = res;
    renderCheckpointsTab();
  } catch (err) {
    showNotice(err instanceof Error ? err.message : "Failed to load checkpoint diff.", "error");
  }
}

async function runDryRunRestore(checkpointId: string, sha: string): Promise<void> {
  state.dryRunPlan = null;
  state.lastRestoreOutcome = null;
  renderCheckpointsTab();
  try {
    const args: Record<string, unknown> = { apply: false };
    if (checkpointId) args.id = checkpointId;
    else if (sha) args.sha = sha;
    const plan = await callTool<DryRunPlan & Record<string, unknown>>("mc_checkpoint_restore", args);
    state.dryRunPlan = plan;
    showNotice(
      `Dry-run ready for ${plan.checkpointId || plan.targetSha}. Confirm within ${plan.ttlSeconds}s to apply.`,
      "warning",
    );
    renderCheckpointsTab();
  } catch (err) {
    showNotice(err instanceof Error ? err.message : "Dry-run restore failed.", "error");
  }
}

async function applyConfirmedRestore(): Promise<void> {
  const plan = state.dryRunPlan;
  if (!plan) return;
  try {
    const args: Record<string, unknown> = {
      apply: true,
      confirmationToken: plan.confirmationToken,
    };
    if (plan.checkpointId) args.id = plan.checkpointId;
    else args.sha = plan.targetSha;

    const outcome = await callTool<{
      safetyCheckpointId: string;
      restoredFiles: string[];
      untouchedFiles: string[];
    }>("mc_checkpoint_restore", args);
    state.dryRunPlan = null;
    state.lastRestoreOutcome = outcome;
    showNotice(
      `Restored ${outcome.restoredFiles.length} file(s). Safety snapshot: ${outcome.safetyCheckpointId}`,
      "success",
    );
    await loadCheckpoints();
  } catch (err) {
    state.dryRunPlan = null;
    showNotice(err instanceof Error ? err.message : "Restore apply failed.", "error");
    renderCheckpointsTab();
  }
}

async function loadSidecar(): Promise<void> {
  state.sidecarLoading = true;
  state.sidecarError = null;
  renderActiveTab();
  try {
    const res = await callTool<SidecarStatusData & Record<string, unknown>>("mc_sidecar_status", {
      auditLimit: 30,
    });
    state.sidecar = res;
  } catch (err) {
    state.sidecarError = err instanceof Error ? err.message : "Failed to query sidecar status.";
  } finally {
    state.sidecarLoading = false;
    renderActiveTab();
  }
}

async function submitDistillNote(note: string): Promise<void> {
  const trimmed = note.trim();
  if (!trimmed) {
    showNotice("Enter a concise lesson note (1–240 characters) before distilling.", "warning");
    return;
  }
  try {
    const res = await callTool<{ lines?: number; bytes?: number }>("mc_sidecar_distill", {
      note: trimmed.slice(0, 240),
    });
    showNotice(
      `Distilled lesson to .memory/auto-memory.md (${res.lines ?? 0}/200 lines, ${res.bytes ?? 0}/3072 B).`,
      "success",
    );
    await loadSidecar();
  } catch (err) {
    showNotice(err instanceof Error ? err.message : "Failed to distill auto-memory note.", "error");
  }
}

function renderLoadingCard(message: string): HTMLElement {
  return el("div", { class: "mc-loading", role: "status" }, message);
}

function renderErrorCard(message: string, onRetry: () => void): HTMLElement {
  const card = el("div", { class: "mc-notice mc-notice--error", role: "alert" });
  card.appendChild(el("span", {}, message));
  const retryBtn = el("button", { type: "button", class: "mc-btn" }, "Retry");
  retryBtn.addEventListener("click", onRetry);
  card.appendChild(retryBtn);
  return card;
}

function renderOverviewTab(): void {
  const panel = document.getElementById("panel-overview");
  if (!panel) return;
  clearNode(panel);

  if (state.overviewLoading && !state.overview) {
    panel.appendChild(renderLoadingCard("Loading .memory/ workspace overview…"));
    return;
  }
  if (state.overviewError) {
    panel.appendChild(renderErrorCard(state.overviewError, () => void loadOverview()));
    return;
  }

  const ov = state.overview;
  const fallbackSummary = state.initialSummary?.sdlcSummary;
  if (!ov && !fallbackSummary) {
    panel.appendChild(
      el("div", { class: "mc-empty" }, "No workspace data loaded yet. Click Refresh to inspect .memory/."),
    );
    return;
  }

  // KPI grid
  const grid = el("div", { class: "mc-grid" });
  const stageVal = ov?.stage ?? fallbackSummary?.stage ?? "Unknown";
  const tasksDone = ov?.tasks.done ?? fallbackSummary?.tasksDone ?? 0;
  const tasksPending = ov?.tasks.pending ?? fallbackSummary?.tasksPending ?? 0;
  const qaVerdict = ov?.qa.verdict ?? fallbackSummary?.qaVerdict ?? "UNKNOWN";
  const featureCount = ov?.featureMap.featureCount ?? fallbackSummary?.featureCount ?? 0;

  const kpis = [
    { label: "SDLC Stage", value: stageVal, sub: ov?.handover.branch || "Active workspace" },
    { label: "Tasks", value: `${tasksDone} / ${tasksDone + tasksPending}`, sub: `${tasksPending} pending` },
    { label: "QA Verdict", value: qaVerdict, sub: ov?.qa.exists ? ".memory/qa-report.md" : "No report yet" },
    { label: "Feature Map", value: String(featureCount), sub: "Indexed verification targets" },
  ];

  for (const k of kpis) {
    const card = el("div", { class: "mc-card" });
    card.appendChild(el("span", { class: "mc-kpi-label" }, k.label));
    card.appendChild(el("span", { class: "mc-kpi-value" }, k.value));
    card.appendChild(el("span", { class: "mc-kpi-sub" }, k.sub));
    grid.appendChild(card);
  }
  panel.appendChild(grid);

  if (!ov) return;

  // Handover excerpt
  const handoverCard = el("div", { class: "mc-card" });
  const hHeader = el("div", { class: "mc-card-header" });
  hHeader.appendChild(el("h2", { class: "mc-card-title" }, "Session Handover"));
  if (ov.handover.timestamp) {
    hHeader.appendChild(el("span", { class: "mc-badge" }, ov.handover.timestamp));
  }
  handoverCard.appendChild(hHeader);
  handoverCard.appendChild(
    el(
      "p",
      { class: "mc-muted" },
      ov.handover.exists && ov.handover.excerpt
        ? ov.handover.excerpt
        : "No .memory/handover.md summary yet. Run cf-bootstrap or cf-handover.",
    ),
  );
  panel.appendChild(handoverCard);

  // Tasks list
  const tasksCard = el("div", { class: "mc-card" });
  const tHeader = el("div", { class: "mc-card-header" });
  tHeader.appendChild(el("h2", { class: "mc-card-title" }, `Active Tasks (${ov.tasks.total})`));
  tasksCard.appendChild(tHeader);
  if (ov.tasks.items.length === 0) {
    tasksCard.appendChild(el("div", { class: "mc-empty" }, "No task checklist items found in .memory/tasks.md."));
  } else {
    const list = el("ul", { class: "mc-list" });
    for (const item of ov.tasks.items.slice(0, 15)) {
      const li = el("li", { class: "mc-list-item" });
      const main = el("div", { class: "mc-list-item-main" });
      main.appendChild(el("div", {}, `${item.done ? "[x]" : "[ ]"} ${item.text}`));
      main.appendChild(el("div", { class: "mc-kpi-sub" }, item.section));
      li.appendChild(main);
      li.appendChild(
        el("span", { class: `mc-badge ${item.done ? "mc-badge--success" : "mc-badge--warning"}` }, item.done ? "Done" : "Open"),
      );
      list.appendChild(li);
    }
    tasksCard.appendChild(list);
  }
  panel.appendChild(tasksCard);

  // Memory document viewer
  const docCard = el("div", { class: "mc-card" });
  const dHeader = el("div", { class: "mc-card-header" });
  dHeader.appendChild(el("h2", { class: "mc-card-title" }, "Allowlisted .memory/ Documents"));
  const btnRow = el("div", { class: "mc-row" });
  for (const d of ov.availableDocs) {
    const b = el(
      "button",
      {
        type: "button",
        class: `mc-btn${state.selectedDoc === d.doc ? " mc-btn--primary" : ""}`,
      },
      `${d.doc}${d.exists ? "" : " (empty)"}`,
    );
    b.addEventListener("click", () => void loadMemoryDoc(d.doc));
    btnRow.appendChild(b);
  }
  docCard.appendChild(dHeader);
  docCard.appendChild(btnRow);

  if (state.auxPaneFileOpenSupported && ov.availableDocs.some((d) => d.doc === state.selectedDoc && d.exists)) {
    const openBtn = el("button", { type: "button", class: "mc-btn" }, `Open .memory/${state.selectedDoc} in Side Pane`);
    openBtn.addEventListener("click", () => void openFileInAuxPane(`.memory/${state.selectedDoc}`));
    docCard.appendChild(el("div", { class: "mc-row" })).appendChild(openBtn);
  }

  if (state.docLoading) {
    docCard.appendChild(renderLoadingCard(`Reading .memory/${state.selectedDoc}…`));
  } else if (state.docContent && state.docContent.doc === state.selectedDoc) {
    if (!state.docContent.exists) {
      docCard.appendChild(el("div", { class: "mc-empty" }, `.memory/${state.selectedDoc} does not exist yet.`));
    } else {
      docCard.appendChild(el("pre", { class: "mc-pre" }, state.docContent.content));
      if (state.docContent.truncated) {
        docCard.appendChild(el("span", { class: "mc-kpi-sub" }, "Truncated at 256 KiB safety ceiling."));
      }
    }
  } else {
    docCard.appendChild(el("div", { class: "mc-muted" }, "Select a document above to inspect redacted contents."));
  }
  panel.appendChild(docCard);
}

function renderQaTab(): void {
  const panel = document.getElementById("panel-qa");
  if (!panel) return;
  clearNode(panel);

  if (state.overviewLoading && !state.overview) {
    panel.appendChild(renderLoadingCard("Loading QA report and Feature Map…"));
    return;
  }
  if (state.overviewError) {
    panel.appendChild(renderErrorCard(state.overviewError, () => void loadOverview()));
    return;
  }
  const ov = state.overview;
  if (!ov) {
    panel.appendChild(el("div", { class: "mc-empty" }, "Click Refresh to inspect QA report and Feature Map."));
    return;
  }

  // QA Verdict card
  const qaCard = el("div", { class: "mc-card" });
  const qHeader = el("div", { class: "mc-card-header" });
  qHeader.appendChild(el("h2", { class: "mc-card-title" }, "Independent QA Gate (.memory/qa-report.md)"));
  const badgeVariant =
    ov.qa.verdict === "SHIP"
      ? "mc-badge--success"
      : ov.qa.verdict === "BLOCK"
        ? "mc-badge--danger"
        : "mc-badge--warning";
  qHeader.appendChild(el("span", { class: `mc-badge ${badgeVariant}` }, ov.qa.verdict));
  qaCard.appendChild(qHeader);
  qaCard.appendChild(
    el(
      "p",
      { class: "mc-muted" },
      ov.qa.exists && ov.qa.summary
        ? ov.qa.summary
        : "No .memory/qa-report.md found. Run Stage 4 cf-qa-review / cf-eval.",
    ),
  );
  if (ov.qa.exists && state.auxPaneFileOpenSupported) {
    const openQa = el("button", { type: "button", class: "mc-btn" }, "Open qa-report.md in Side Pane");
    openQa.addEventListener("click", () => void openFileInAuxPane(".memory/qa-report.md"));
    qaCard.appendChild(el("div", { class: "mc-row" })).appendChild(openQa);
  }
  panel.appendChild(qaCard);

  // Feature Map card
  const fmCard = el("div", { class: "mc-card" });
  const fmHeader = el("div", { class: "mc-card-header" });
  fmHeader.appendChild(el("h2", { class: "mc-card-title" }, `Feature Map Targets (${ov.featureMap.featureCount})`));
  if (ov.featureMap.baseUrl) {
    fmHeader.appendChild(el("span", { class: "mc-badge mc-mono" }, ov.featureMap.baseUrl));
  }
  fmCard.appendChild(fmHeader);

  if (!ov.featureMap.exists || ov.featureMap.targets.length === 0) {
    fmCard.appendChild(
      el("div", { class: "mc-empty" }, "No machine-readable feature-map targets found in .memory/feature-map.md."),
    );
  } else {
    const list = el("ul", { class: "mc-list" });
    for (const target of ov.featureMap.targets) {
      const li = el("li", { class: "mc-list-item" });
      const main = el("div", { class: "mc-list-item-main" });
      main.appendChild(el("div", { class: "mc-mono" }, `${target.feature} — ${target.route}`));
      main.appendChild(
        el(
          "div",
          { class: "mc-kpi-sub" },
          `Expected HTTP ${target.expectedStatus ?? 200} · ${target.selectorCount} selector assertions`,
        ),
      );
      li.appendChild(main);
      list.appendChild(li);
    }
    fmCard.appendChild(list);
  }
  panel.appendChild(fmCard);
}

function renderCheckpointsTab(): void {
  const panel = document.getElementById("panel-checkpoints");
  if (!panel) return;
  clearNode(panel);

  if (state.checkpointsLoading && state.checkpoints.length === 0) {
    panel.appendChild(renderLoadingCard("Querying cf-rewind Git-Shadow checkpoints…"));
    return;
  }
  if (state.checkpointsError) {
    panel.appendChild(renderErrorCard(state.checkpointsError, () => void loadCheckpoints()));
    return;
  }

  // Two-phase confirmation box if dry-run is active
  if (state.dryRunPlan) {
    const plan = state.dryRunPlan;
    const box = el("div", { class: "mc-confirm-box", role: "alert" });
    box.appendChild(
      el(
        "strong",
        {},
        `Two-Phase Restore Confirmation Required -> ${plan.checkpointId || plan.targetSha.slice(0, 12)}`,
      ),
    );
    box.appendChild(
      el(
        "div",
        {},
        `Would restore ${plan.wouldRestoreFiles.length} tracked file(s). ${plan.untouchedFiles.length} untracked/post-checkpoint file(s) will remain untouched. Token expires at ${plan.expiresAt}.`,
      ),
    );
    if (plan.wouldRestoreFiles.length > 0) {
      box.appendChild(el("pre", { class: "mc-pre" }, plan.wouldRestoreFiles.slice(0, 30).join("\n")));
    }
    const row = el("div", { class: "mc-row" });
    const applyBtn = el("button", { type: "button", class: "mc-btn mc-btn--danger" }, "Confirm Apply Restore");
    applyBtn.addEventListener("click", () => void applyConfirmedRestore());
    const cancelBtn = el("button", { type: "button", class: "mc-btn" }, "Cancel");
    cancelBtn.addEventListener("click", () => {
      state.dryRunPlan = null;
      renderCheckpointsTab();
    });
    row.appendChild(applyBtn);
    row.appendChild(cancelBtn);
    box.appendChild(row);
    panel.appendChild(box);
  }

  if (state.lastRestoreOutcome) {
    const out = state.lastRestoreOutcome;
    const okBox = el("div", { class: "mc-notice mc-notice--success" });
    okBox.appendChild(
      el(
        "span",
        {},
        `Applied restore: ${out.restoredFiles.length} file(s) restored, ${out.untouchedFiles.length} untouched. Pre-restore safety checkpoint: ${out.safetyCheckpointId}`,
      ),
    );
    panel.appendChild(okBox);
  }

  // Checkpoint list
  const listCard = el("div", { class: "mc-card" });
  const header = el("div", { class: "mc-card-header" });
  header.appendChild(el("h2", { class: "mc-card-title" }, `Git-Shadow Checkpoints (${state.checkpoints.length})`));
  const controls = el("div", { class: "mc-row" });
  const statToggle = el(
    "button",
    { type: "button", class: "mc-btn" },
    state.diffStatOnly ? "Diff Mode: --stat" : "Diff Mode: Full Patch",
  );
  statToggle.addEventListener("click", () => {
    state.diffStatOnly = !state.diffStatOnly;
    renderCheckpointsTab();
  });
  const refreshBtn = el("button", { type: "button", class: "mc-btn" }, "Reload Checkpoints");
  refreshBtn.addEventListener("click", () => void loadCheckpoints());
  controls.appendChild(statToggle);
  controls.appendChild(refreshBtn);
  header.appendChild(controls);
  listCard.appendChild(header);

  if (state.checkpoints.length === 0) {
    listCard.appendChild(
      el("div", { class: "mc-empty" }, "No Git-Shadow checkpoints recorded for this workspace yet."),
    );
  } else {
    const list = el("ul", { class: "mc-list" });
    for (const ckpt of state.checkpoints) {
      const li = el("li", { class: "mc-list-item" });
      const main = el("div", { class: "mc-list-item-main" });
      main.appendChild(
        el(
          "div",
          { class: "mc-mono" },
          `${ckpt.checkpointId} · ${ckpt.snapshotSha ? ckpt.snapshotSha.slice(0, 10) : "no-sha"} (${ckpt.snapshotType})`,
        ),
      );
      main.appendChild(
        el(
          "div",
          { class: "mc-kpi-sub" },
          `${ckpt.kind} · ${ckpt.branch || "detached"} · ${formatTs(ckpt.timestamp)} · ${ckpt.targetSummary || "turn snapshot"}`,
        ),
      );
      li.appendChild(main);

      const actRow = el("div", { class: "mc-row" });
      const restorable = Boolean(ckpt.snapshotSha);
      const diffBtn = el("button", { type: "button", class: "mc-btn" }, "Preview Diff");
      diffBtn.disabled = !restorable;
      diffBtn.addEventListener("click", () => void loadCheckpointDiff(ckpt.checkpointId, ckpt.snapshotSha));

      const dryBtn = el("button", { type: "button", class: "mc-btn mc-btn--primary" }, "Dry-Run Restore");
      dryBtn.disabled = !restorable;
      dryBtn.addEventListener("click", () => void runDryRunRestore(ckpt.checkpointId, ckpt.snapshotSha));

      actRow.appendChild(diffBtn);
      actRow.appendChild(dryBtn);
      li.appendChild(actRow);
      list.appendChild(li);
    }
    listCard.appendChild(list);
  }
  panel.appendChild(listCard);

  // Diff viewer
  if (state.selectedDiff) {
    const diffCard = el("div", { class: "mc-card" });
    const dHead = el("div", { class: "mc-card-header" });
    dHead.appendChild(
      el(
        "h2",
        { class: "mc-card-title" },
        `Diff Preview (${state.selectedDiff.checkpointId || state.selectedDiff.sha.slice(0, 10)})`,
      ),
    );
    if (state.selectedDiff.truncated) {
      dHead.appendChild(el("span", { class: "mc-badge mc-badge--warning" }, "Capped at 512 KiB"));
    }
    diffCard.appendChild(dHead);
    diffCard.appendChild(
      el("pre", { class: "mc-pre" }, state.selectedDiff.diff.trim() || "No tracked differences against this snapshot."),
    );
    panel.appendChild(diffCard);
  }
}

function renderTelemetryTab(): void {
  const panel = document.getElementById("panel-telemetry");
  if (!panel) return;
  clearNode(panel);

  if (state.sidecarLoading && !state.sidecar) {
    panel.appendChild(renderLoadingCard("Inspecting 0600 AF_UNIX sidecar & auto-memory budget…"));
    return;
  }
  if (state.sidecarError) {
    panel.appendChild(renderErrorCard(state.sidecarError, () => void loadSidecar()));
    return;
  }
  const sc = state.sidecar;
  if (!sc) {
    panel.appendChild(el("div", { class: "mc-empty" }, "Click Refresh to inspect sidecar telemetry."));
    return;
  }

  // Status KPI grid
  const grid = el("div", { class: "mc-grid" });
  const cards = [
    { label: "Sidecar Daemon", value: sc.running ? "Running" : "Idle", sub: sc.pid ? `PID ${sc.pid}` : "Fail-open spool" },
    { label: "Spool Queue", value: String(sc.spoolCount), sub: "Pending NDJSON events" },
    { label: "Audit Log", value: `${sc.auditBytes} B`, sub: `State source: ${sc.stateRootSource}` },
    {
      label: "Auto-Memory Budget",
      value: sc.autoMemory.withinBudget ? "Within Cap" : "Over Cap",
      sub: `${sc.autoMemory.lines}/${sc.autoMemory.maxLines} lines · ${sc.autoMemory.bytes}/${sc.autoMemory.maxBytes} B`,
    },
  ];
  for (const c of cards) {
    const card = el("div", { class: "mc-card" });
    card.appendChild(el("span", { class: "mc-kpi-label" }, c.label));
    card.appendChild(el("span", { class: "mc-kpi-value" }, c.value));
    card.appendChild(el("span", { class: "mc-kpi-sub" }, c.sub));
    grid.appendChild(card);
  }
  panel.appendChild(grid);

  // Auto-memory meter + distill form
  const memCard = el("div", { class: "mc-card" });
  memCard.appendChild(el("h2", { class: "mc-card-title" }, "Auto-Memory Meter (.memory/auto-memory.md)"));

  const lineMeter = el("div", { class: "mc-meter", role: "progressbar", "aria-valuenow": String(sc.autoMemory.lineUtilizationPct), "aria-valuemin": "0", "aria-valuemax": "100" });
  const lineFill = el("div", {
    class: `mc-meter-fill${sc.autoMemory.lineUtilizationPct > 85 ? " mc-meter-fill--warn" : ""}`,
  });
  lineFill.style.width = `${sc.autoMemory.lineUtilizationPct}%`;
  lineMeter.appendChild(lineFill);
  memCard.appendChild(el("span", { class: "mc-kpi-sub" }, `Lines: ${sc.autoMemory.lines} / ${sc.autoMemory.maxLines} (${sc.autoMemory.lineUtilizationPct}%)`));
  memCard.appendChild(lineMeter);

  const byteMeter = el("div", { class: "mc-meter", role: "progressbar", "aria-valuenow": String(sc.autoMemory.byteUtilizationPct), "aria-valuemin": "0", "aria-valuemax": "100" });
  const byteFill = el("div", {
    class: `mc-meter-fill${sc.autoMemory.byteUtilizationPct > 85 ? " mc-meter-fill--warn" : ""}`,
  });
  byteFill.style.width = `${sc.autoMemory.byteUtilizationPct}%`;
  byteMeter.appendChild(byteFill);
  memCard.appendChild(el("span", { class: "mc-kpi-sub" }, `Bytes: ${sc.autoMemory.bytes} / ${sc.autoMemory.maxBytes} B (${sc.autoMemory.byteUtilizationPct}%)`));
  memCard.appendChild(byteMeter);

  const field = el("div", { class: "mc-field" });
  const label = el("label", { class: "mc-label", for: "mc-distill-input" }, "Distill Redacted Lesson (max 240 chars)");
  const input = el("input", {
    id: "mc-distill-input",
    type: "text",
    class: "mc-input",
    maxlength: "240",
    placeholder: "e.g., Always run check_docs_sync.py --changed before committing",
  });
  const submitBtn = el("button", { type: "button", class: "mc-btn mc-btn--primary" }, "Distill to Auto-Memory");
  submitBtn.addEventListener("click", () => {
    void submitDistillNote(input.value);
    input.value = "";
  });
  field.appendChild(label);
  const formRow = el("div", { class: "mc-row" });
  formRow.appendChild(input);
  formRow.appendChild(submitBtn);
  field.appendChild(formRow);
  memCard.appendChild(field);
  panel.appendChild(memCard);

  // Recent audit events
  const evCard = el("div", { class: "mc-card" });
  const evHeader = el("div", { class: "mc-card-header" });
  evHeader.appendChild(el("h2", { class: "mc-card-title" }, `Redacted Telemetry Audit Feed (${sc.recentEvents.length})`));
  const reloadBtn = el("button", { type: "button", class: "mc-btn" }, "Reload Feed");
  reloadBtn.addEventListener("click", () => void loadSidecar());
  evHeader.appendChild(reloadBtn);
  evCard.appendChild(evHeader);

  if (sc.recentEvents.length === 0) {
    evCard.appendChild(el("div", { class: "mc-empty" }, "No redacted telemetry-audit.jsonl entries recorded yet."));
  } else {
    const list = el("ul", { class: "mc-list" });
    for (const ev of sc.recentEvents) {
      const li = el("li", { class: "mc-list-item" });
      const main = el("div", { class: "mc-list-item-main" });
      main.appendChild(el("div", { class: "mc-mono" }, `${ev.eventName} · ${ev.hook || ev.toolName || ev.eventType}`));
      main.appendChild(el("div", { class: "mc-muted" }, ev.summary || "(no summary)"));
      main.appendChild(el("div", { class: "mc-kpi-sub" }, formatTs(ev.timestamp)));
      li.appendChild(main);
      li.appendChild(
        el(
          "span",
          { class: `mc-badge ${ev.status === "error" ? "mc-badge--danger" : "mc-badge--info"}` },
          ev.status,
        ),
      );
      list.appendChild(li);
    }
    evCard.appendChild(list);
  }
  panel.appendChild(evCard);
}

function renderActiveTab(): void {
  if (state.activeTab === "overview") renderOverviewTab();
  else if (state.activeTab === "qa") renderQaTab();
  else if (state.activeTab === "checkpoints") renderCheckpointsTab();
  else if (state.activeTab === "telemetry") renderTelemetryTab();
}

async function handleSendSummary(): Promise<void> {
  if (!state.capabilities.canSendMessage) return;
  const ov = state.overview;
  const summary = ov
    ? `Mission Control Summary (${ov.workspaceRoot}): Stage=${ov.stage} | Tasks=${ov.tasks.done}/${ov.tasks.total} | QA=${ov.qa.verdict} | Features=${ov.featureMap.featureCount} | AutoMemory=${ov.autoMemory.lines}/${ov.autoMemory.maxLines} lines`
    : `Mission Control Summary (${state.workspaceRoot || "workspace"})`;
  try {
    await app.sendMessage({
      role: "user",
      content: [{ type: "text", text: summary }],
    });
    showNotice("Summary sent to conversation.", "success");
  } catch (err) {
    showNotice(err instanceof Error ? err.message : "Unable to send summary message.", "error");
  }
}

async function handleAttachQaContext(): Promise<void> {
  if (!state.capabilities.canUpdateModelContext) return;
  const ov = state.overview;
  const contextText = ov
    ? `Code Factory QA & Feature Map Context:\n- Workspace: ${ov.workspaceRoot}\n- Stage: ${ov.stage}\n- QA Verdict: ${ov.qa.verdict}\n- QA Summary: ${ov.qa.summary || "none"}\n- Feature Targets: ${ov.featureMap.featureCount} (${ov.featureMap.routes.join(", ") || "none"})`
    : "Code Factory QA Context unavailable — refresh Mission Control first.";
  try {
    await app.updateModelContext({
      content: [{ type: "text", text: contextText }],
    });
    showNotice("Attached QA context pill to your next message.", "success");
  } catch (err) {
    showNotice(err instanceof Error ? err.message : "Unable to attach model context.", "error");
  }
}

function wireStaticControls(): void {
  document.getElementById("btn-notice-dismiss")?.addEventListener("click", hideNotice);
  document.getElementById("btn-send-summary")?.addEventListener("click", () => void handleSendSummary());
  document.getElementById("btn-attach-qa")?.addEventListener("click", () => void handleAttachQaContext());
  document.getElementById("btn-refresh")?.addEventListener("click", () => {
    if (state.activeTab === "overview" || state.activeTab === "qa") void loadOverview();
    else if (state.activeTab === "checkpoints") void loadCheckpoints();
    else if (state.activeTab === "telemetry") void loadSidecar();
  });

  const tabs: TabId[] = ["overview", "qa", "checkpoints", "telemetry"];
  for (const t of tabs) {
    document.getElementById(`tab-${t}`)?.addEventListener("click", () => setActiveTab(t));
  }
}

async function bootstrap(): Promise<void> {
  wireStaticControls();

  // Register ALL handlers BEFORE app.connect() so no initial notification is missed!
  app.ontoolinput = (params) => {
    const args = (params?.arguments ?? {}) as { workspacePath?: string; tab?: TabId };
    if (typeof args.workspacePath === "string" && args.workspacePath.trim()) {
      state.workspaceRoot = args.workspacePath.trim();
    }
    if (args.tab && ["overview", "qa", "checkpoints", "telemetry"].includes(args.tab)) {
      state.activeTab = args.tab;
    }
    updateHeader();
    renderActiveTab();
  };

  app.ontoolresult = (result) => {
    const payload = (result?.structuredContent ?? null) as OpenToolPayload | null;
    if (!payload) return;
    const prevWorkspace = state.workspaceRoot;
    state.initialSummary = payload;
    if (payload.pluginVersion) state.pluginVersion = payload.pluginVersion;
    if (payload.workspaceRoot) state.workspaceRoot = payload.workspaceRoot;
    if (prevWorkspace && payload.workspaceRoot && payload.workspaceRoot !== prevWorkspace) {
      state.overview = null;
    }
    if (Array.isArray(payload.checkpoints) && state.checkpoints.length === 0) {
      state.checkpoints = payload.checkpoints;
    }
    if (payload.activeTab && ["overview", "qa", "checkpoints", "telemetry"].includes(payload.activeTab)) {
      setActiveTab(payload.activeTab);
    } else {
      renderActiveTab();
      void ensureTabDataLoaded(state.activeTab);
    }
    updateHeader();
  };

  app.ontoolcancelled = (params) => {
    showNotice(`Tool execution cancelled${params?.reason ? `: ${params.reason}` : "."}`, "warning");
  };

  app.onhostcontextchanged = (ctx) => {
    if (ctx.theme) applyDocumentTheme(ctx.theme);
    if (ctx.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
  };

  try {
    await app.connect();
    state.connected = true;
    state.capabilities = detectSurfaceCapabilities(app.getHostCapabilities());

    const ctx = app.getHostContext();
    if (ctx?.theme) applyDocumentTheme(ctx.theme);
    if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables);

    updateHeader();
    setActiveTab(state.activeTab);
  } catch (err) {
    showNotice(
      `Unable to connect to MCP Apps host: ${err instanceof Error ? err.message : String(err)}`,
      "error",
    );
  }
}

void bootstrap();
