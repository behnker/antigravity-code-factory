import briefLintRulesData from "@/data/brief-lint-rules.json";
import type {
  CiBudgetSarifLab,
  CiStreamTraceScenario,
  ContextBudgetLab,
  ImageBriefLab,
  LoopAutonomyLab,
  MicroLab,
  NativeTriageLab,
  ScenarioDrillLab,
  SwarmPartitionLab,
  VideoChapter,
  WebsiteFactoryLab,
} from "./schemas";

export type A11yOracleLab = Extract<MicroLab, { kind: "a11y-oracle-lab" }>;

const HEX6_RE = /^#([0-9a-fA-F]{6})$/;

export interface RgbColor {
  r: number;
  g: number;
  b: number;
}

export function parseHexColor(hex: string): RgbColor | null {
  const match = HEX6_RE.exec(hex.trim());
  if (!match) return null;
  const num = Number.parseInt(match[1], 16);
  return {
    r: (num >> 16) & 255,
    g: (num >> 8) & 255,
    b: num & 255,
  };
}

export function relativeLuminance({ r, g, b }: RgbColor): number {
  const channel = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

export function computeContrastRatio(fgHex: string, bgHex: string): number {
  const fg = parseHexColor(fgHex);
  const bg = parseHexColor(bgHex);
  if (!fg || !bg) return 1;
  const lumFg = relativeLuminance(fg);
  const lumBg = relativeLuminance(bg);
  const lighter = Math.max(lumFg, lumBg);
  const darker = Math.min(lumFg, lumBg);
  return Number(((lighter + 0.05) / (darker + 0.05)).toFixed(2));
}

/* -------------------------------------------------------------------------- */
/* Glass contrast (spec design-md-integration §3.4 / §5.2, ADR-0010)           */
/* Same math as skills/cf-design-tokens design-bridge: float sRGB lerp with    */
/* GLASS_SAMPLES_PER_SEGMENT samples per backdrop segment (stops inclusive),   */
/* fill composited over each sample without rounding, WCAG 2.x luminance with  */
/* the 0.03928 knee, minimum ratio wins.                                       */
/* -------------------------------------------------------------------------- */

export const GLASS_SAMPLES_PER_SEGMENT = 16;

function contrastFromLuminance(a: number, b: number): number {
  const lighter = Math.max(a, b);
  const darker = Math.min(a, b);
  return (lighter + 0.05) / (darker + 0.05);
}

function lerpRgb(from: RgbColor, to: RgbColor, t: number): RgbColor {
  return {
    r: from.r + (to.r - from.r) * t,
    g: from.g + (to.g - from.g) * t,
    b: from.b + (to.b - from.b) * t,
  };
}

/** Source-over composite of `fill` at `alpha` onto opaque `backdrop` (no rounding). */
export function compositeOver(
  fill: RgbColor,
  alpha: number,
  backdrop: RgbColor,
): RgbColor {
  const a = Math.min(1, Math.max(0, alpha));
  return {
    r: fill.r * a + backdrop.r * (1 - a),
    g: fill.g * a + backdrop.g * (1 - a),
    b: fill.b * a + backdrop.b * (1 - a),
  };
}

/**
 * Samples a linear gradient through `stops`: each segment contributes
 * `samplesPerSegment` evenly spaced points with both endpoints included.
 * Shared endpoints between segments are emitted once.
 */
export function sampleBackdrop(
  stops: readonly RgbColor[],
  samplesPerSegment: number = GLASS_SAMPLES_PER_SEGMENT,
): RgbColor[] {
  if (stops.length === 0) return [];
  if (stops.length === 1) return [{ ...stops[0] }];
  // n steps per segment => n + 1 points per segment (both stops inclusive),
  // matching composite-golden.json and generate-tokens.mjs (t = i / n).
  const n = Math.max(1, Math.floor(samplesPerSegment));
  const samples: RgbColor[] = [];
  for (let s = 0; s < stops.length - 1; s += 1) {
    for (let i = s === 0 ? 0 : 1; i <= n; i += 1) {
      samples.push(lerpRgb(stops[s], stops[s + 1], i / n));
    }
  }
  return samples;
}

function toHex({ r, g, b }: RgbColor): string {
  const ch = (c: number) =>
    Math.min(255, Math.max(0, Math.round(c))).toString(16).padStart(2, "0");
  return `#${ch(r)}${ch(g)}${ch(b)}`;
}

export interface GlassContrastInput {
  stops: readonly string[];
  textHex: string;
  fillHex: string;
  alpha: number;
  passThreshold?: number;
}

export interface GlassContrastStopResult {
  hex: string;
  ratio: number;
}

export interface GlassContrastEvaluation {
  /** One entry per backdrop STOP (display values; ratio unrounded). */
  perStop: GlassContrastStopResult[];
  /** Minimum over the full sampled gradient (unrounded). */
  minRatio: number;
  /** Lower-case hex of the (rounded) backdrop sample that produced `minRatio`. */
  worstStopHex: string;
  pass: boolean;
}

export function evaluateGlassContrast({
  stops,
  textHex,
  fillHex,
  alpha,
  passThreshold = 4.5,
}: GlassContrastInput): GlassContrastEvaluation {
  const text = parseHexColor(textHex);
  const fill = parseHexColor(fillHex);
  const parsedStops = stops
    .map((hex) => parseHexColor(hex))
    .filter((c): c is RgbColor => c !== null);

  if (!text || !fill || parsedStops.length === 0 || !Number.isFinite(alpha)) {
    return { perStop: [], minRatio: 1, worstStopHex: "", pass: false };
  }

  const textLum = relativeLuminance(text);
  const ratioOver = (backdrop: RgbColor) =>
    contrastFromLuminance(
      textLum,
      relativeLuminance(compositeOver(fill, alpha, backdrop)),
    );

  const perStop = parsedStops.map((stop) => ({
    hex: toHex(stop),
    ratio: ratioOver(stop),
  }));

  let minRatio = Number.POSITIVE_INFINITY;
  let worst = parsedStops[0];
  for (const sample of sampleBackdrop(parsedStops)) {
    const ratio = ratioOver(sample);
    if (ratio < minRatio) {
      minRatio = ratio;
      worst = sample;
    }
  }

  return {
    perStop,
    minRatio,
    worstStopHex: toHex(worst),
    pass: minRatio >= passThreshold,
  };
}

export function classifyWcagContrast(ratio: number): "AAA" | "AA" | "FAIL" {
  if (ratio >= 7) return "AAA";
  if (ratio >= 4.5) return "AA";
  return "FAIL";
}

export function findActiveChapterForTime(
  chapters: readonly VideoChapter[],
  currentTimeSeconds: number,
): VideoChapter | null {
  if (chapters.length === 0) return null;
  const safeTime =
    Number.isFinite(currentTimeSeconds) && currentTimeSeconds >= 0
      ? currentTimeSeconds
      : 0;
  let active = chapters[0];
  for (const chapter of chapters) {
    if (chapter.timestampSeconds <= safeTime + 0.15) {
      active = chapter;
    }
  }
  return active;
}

export interface ScenarioDrillEvaluation {
  answeredCount: number;
  correctCount: number;
  totalCount: number;
  passed: boolean;
}

export function evaluateScenarioDrill(
  lab: ScenarioDrillLab,
  selections: Record<string, string>,
): ScenarioDrillEvaluation {
  let answeredCount = 0;
  let correctCount = 0;
  for (const scenario of lab.scenarios) {
    const chosenId = selections[scenario.id];
    if (!chosenId) continue;
    answeredCount += 1;
    const option = scenario.options.find((opt) => opt.id === chosenId);
    if (option?.isCorrect) {
      correctCount += 1;
    }
  }
  const totalCount = lab.scenarios.length;
  return {
    answeredCount,
    correctCount,
    totalCount,
    passed: totalCount > 0 && correctCount === totalCount,
  };
}

export interface ContextBudgetEvaluation {
  alwaysOnBytes: number;
  skillBytes: number;
  budgetBytes: number;
  utilizationPercent: number;
  withinBudget: boolean;
  missingCriticalIds: string[];
  misplacedIds: string[];
  passed: boolean;
}

export function evaluateContextBudget(
  lab: ContextBudgetLab,
  placements: Record<string, "always-on" | "progressive-skill">,
): ContextBudgetEvaluation {
  let alwaysOnBytes = 0;
  let skillBytes = 0;
  const missingCriticalIds: string[] = [];
  const misplacedIds: string[] = [];

  for (const mod of lab.modules) {
    const current =
      placements[mod.id] ??
      (mod.defaultAlwaysOn ? "always-on" : "progressive-skill");
    if (current === "always-on") {
      alwaysOnBytes += mod.bytes;
    } else {
      skillBytes += mod.bytes;
      if (mod.criticalSecurity) {
        missingCriticalIds.push(mod.id);
      }
    }
    if (current !== mod.recommendedPlacement) {
      misplacedIds.push(mod.id);
    }
  }

  const withinBudget = alwaysOnBytes <= lab.budgetBytes;
  const utilizationPercent = Math.min(
    200,
    Math.round((alwaysOnBytes / lab.budgetBytes) * 100),
  );
  return {
    alwaysOnBytes,
    skillBytes,
    budgetBytes: lab.budgetBytes,
    utilizationPercent,
    withinBudget,
    missingCriticalIds,
    misplacedIds,
    passed: withinBudget && missingCriticalIds.length === 0 && misplacedIds.length === 0,
  };
}

export interface LoopAutonomyEvaluation {
  correctTasks: number;
  totalTasks: number;
  withinLoopCap: boolean;
  decoupledVerifier: boolean;
  verdict: "lit-factory" | "needs-guardrails" | "dark-factory-risk";
  passed: boolean;
}

export function evaluateLoopAutonomy(
  lab: LoopAutonomyLab,
  taskModes: Record<string, "lights-out" | "human-lit">,
  loopCount: number,
  decoupledVerifier: boolean,
): LoopAutonomyEvaluation {
  let correctTasks = 0;
  let highBlastLightsOut = false;

  for (const task of lab.tasks) {
    const mode = taskModes[task.id] ?? task.defaultMode;
    if (mode === task.expectedMode) {
      correctTasks += 1;
    }
    if (task.blastRadius === "high" && mode === "lights-out") {
      highBlastLightsOut = true;
    }
  }

  const totalTasks = lab.tasks.length;
  const withinLoopCap = loopCount >= lab.minLoops && loopCount <= lab.maxLoops;
  const passed =
    correctTasks === totalTasks && withinLoopCap && decoupledVerifier;

  let verdict: LoopAutonomyEvaluation["verdict"] = "needs-guardrails";
  if (passed) {
    verdict = "lit-factory";
  } else if (highBlastLightsOut || !decoupledVerifier || loopCount > lab.maxLoops) {
    verdict = "dark-factory-risk";
  }

  return {
    correctTasks,
    totalTasks,
    withinLoopCap,
    decoupledVerifier,
    verdict,
    passed,
  };
}

export interface SwarmPartitionEvaluation {
  collisionPaths: string[];
  unassignedPaths: string[];
  verifierWritePaths: string[];
  misroutedPaths: string[];
  passed: boolean;
}

export function evaluateSwarmPartition(
  lab: SwarmPartitionLab,
  assignments: Record<string, readonly string[]>,
): SwarmPartitionEvaluation {
  const collisionPaths: string[] = [];
  const unassignedPaths: string[] = [];
  const verifierWritePaths: string[] = [];
  const misroutedPaths: string[] = [];

  for (const file of lab.files) {
    const assigned = assignments[file.id] ?? file.initialWorkers;
    if (assigned.length === 0) {
      unassignedPaths.push(file.path);
    } else if (assigned.length > 1) {
      collisionPaths.push(file.path);
    }
    if (
      assigned.includes("@verifier") &&
      file.recommendedWorker !== "@verifier"
    ) {
      verifierWritePaths.push(file.path);
    }
    if (
      assigned.length !== 1 ||
      assigned[0] !== file.recommendedWorker
    ) {
      misroutedPaths.push(file.path);
    }
  }

  return {
    collisionPaths,
    unassignedPaths,
    verifierWritePaths,
    misroutedPaths,
    passed:
      collisionPaths.length === 0 &&
      unassignedPaths.length === 0 &&
      verifierWritePaths.length === 0 &&
      misroutedPaths.length === 0,
  };
}

export interface WebsiteFactoryLabEvaluation {
  contrastRatio: number;
  wcagGrade: "AAA" | "AA" | "FAIL";
  contrastPass: boolean;
  estimatedGlbKb: number;
  reductionPercent: number;
  glbPass: boolean;
  geoPassedCount: number;
  geoTotalCount: number;
  geoPass: boolean;
  passed: boolean;
}

export function evaluateWebsiteFactoryLab(
  lab: WebsiteFactoryLab,
  selectedPresetId: string,
  enabledOptimizationIds: readonly string[],
  enabledGeoCheckIds: readonly string[],
): WebsiteFactoryLabEvaluation {
  const preset =
    lab.contrastPresets.find((p) => p.id === selectedPresetId) ??
    lab.contrastPresets[0];
  const ratio = preset ? computeContrastRatio(preset.fgHex, preset.bgHex) : 1;
  const wcagGrade = classifyWcagContrast(ratio);
  const contrastPass = ratio >= 4.5;

  let remainingSize = lab.rawGlbKb;
  for (const opt of lab.glbOptimizations) {
    if (enabledOptimizationIds.includes(opt.id)) {
      remainingSize *= 1 - opt.reductionFactor;
    }
  }
  const estimatedGlbKb = Math.max(1, Math.round(remainingSize));
  const reductionPercent = Number(
    (((lab.rawGlbKb - estimatedGlbKb) / lab.rawGlbKb) * 100).toFixed(1),
  );
  const glbPass = estimatedGlbKb <= lab.glbTargetKb;

  const geoTotalCount = lab.geoChecks.length;
  const geoPassedCount = lab.geoChecks.filter((check) =>
    enabledGeoCheckIds.includes(check.id),
  ).length;
  const geoPass = geoTotalCount > 0 && geoPassedCount === geoTotalCount;

  return {
    contrastRatio: ratio,
    wcagGrade,
    contrastPass,
    estimatedGlbKb,
    reductionPercent,
    glbPass,
    geoPassedCount,
    geoTotalCount,
    geoPass,
    passed: contrastPass && glbPass && geoPass,
  };
}

export interface CiModelRateCard {
  input: number;
  cacheRead: number;
  output: number;
  thinking: number;
}

export const CI_PRICING_USD_PER_1M: Record<
  CiStreamTraceScenario["model"],
  CiModelRateCard
> = {
  "gemini-2.5-flash": {
    input: 0.15,
    cacheRead: 0.0375,
    output: 0.6,
    thinking: 0.6,
  },
  "gemini-2.5-pro": {
    input: 1.25,
    cacheRead: 0.3125,
    output: 10.0,
    thinking: 10.0,
  },
  "gemini-4-neon": {
    input: 1.25,
    cacheRead: 0.3125,
    output: 10.0,
    thinking: 10.0,
  },
};

export function estimateCiRunCostUsd(
  scenario: Pick<
    CiStreamTraceScenario,
    "model" | "inputTokens" | "cacheReadTokens" | "outputTokens" | "thinkingTokens"
  >,
): number {
  const rates = CI_PRICING_USD_PER_1M[scenario.model];
  const uncachedInput = Math.max(0, scenario.inputTokens - scenario.cacheReadTokens);
  const totalUsd =
    (uncachedInput * rates.input +
      scenario.cacheReadTokens * rates.cacheRead +
      scenario.outputTokens * rates.output +
      scenario.thinkingTokens * rates.thinking) /
    1_000_000;
  return Number(totalUsd.toFixed(4));
}

export type CiBreakerStatus =
  | "PASS"
  | "CIRCUIT_BREAKER_MAX_TURNS"
  | "CIRCUIT_BREAKER_TIMEOUT"
  | "CIRCUIT_BREAKER_MAX_BUDGET"
  | "UNSAFE_CI_CONFIG";

export interface CiBudgetSarifConfig {
  scenarioId: string;
  maxTurns: number;
  maxSeconds: number;
  maxBudgetUsd: number;
  sandboxEnabled: boolean;
  dangerouslySkipPermissions: boolean;
}

export interface CiBudgetSarifEvaluation {
  scenario: CiStreamTraceScenario;
  estimatedUsd: number;
  turnsUsed: number;
  secondsUsed: number;
  exitCode: 0 | 1 | 2 | 3 | 4 | 5;
  breakerStatus: CiBreakerStatus;
  sarifPreview: string;
  junitSummary: string;
  safetyCompliant: boolean;
  withinTargetCaps: boolean;
  healthyScenarioPasses: boolean;
  runawayCaught: boolean;
  passed: boolean;
}

function escapeXmlAttr(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function buildSarifPreview(
  scenario: CiStreamTraceScenario,
  breakerStatus: CiBreakerStatus,
  estimatedUsd: number,
  config: CiBudgetSarifConfig,
): string {
  const results: Array<{
    ruleId: string;
    level: "error" | "warning" | "note";
    message: { text: string };
    locations?: Array<{
      physicalLocation: {
        artifactLocation: { uri: string };
        region: { startLine: number };
      };
    }>;
  }> = [];

  if (breakerStatus === "UNSAFE_CI_CONFIG") {
    results.push({
      ruleId: "CF-CI-SANDBOX",
      level: "error",
      message: {
        text: "Refused headless CI execution: --sandbox is mandatory and --dangerously-skip-permissions is forbidden.",
      },
    });
  } else if (breakerStatus === "CIRCUIT_BREAKER_MAX_TURNS") {
    results.push({
      ruleId: "CF-CI-TURNS",
      level: "error",
      message: {
        text: `Circuit breaker tripped: ${scenario.simulatedTurns} turns exceeded --max-turns ${config.maxTurns}.`,
      },
    });
  } else if (breakerStatus === "CIRCUIT_BREAKER_TIMEOUT") {
    results.push({
      ruleId: "CF-CI-TIMEOUT",
      level: "error",
      message: {
        text: `Circuit breaker tripped: ${scenario.simulatedSeconds}s exceeded --max-seconds ${config.maxSeconds}s.`,
      },
    });
  } else if (breakerStatus === "CIRCUIT_BREAKER_MAX_BUDGET") {
    results.push({
      ruleId: "CF-CI-BUDGET",
      level: "error",
      message: {
        text: `Circuit breaker tripped: estimated $${estimatedUsd.toFixed(4)} exceeded --max-budget-usd $${config.maxBudgetUsd.toFixed(2)}.`,
      },
    });
  } else if (scenario.expectedVerdict === "BLOCK") {
    results.push({
      ruleId: scenario.sampleDefectRuleId,
      level: "error",
      message: { text: scenario.explanation },
      locations: [
        {
          physicalLocation: {
            artifactLocation: { uri: scenario.sampleDefectFile },
            region: { startLine: scenario.sampleDefectLine },
          },
        },
      ],
    });
  }

  return JSON.stringify(
    {
      $schema: "https://json.schemastore.org/sarif-2.1.0.json",
      version: "2.1.0",
      runs: [
        {
          tool: {
            driver: {
              name: "code-factory-ci-runner",
              semanticVersion: "3.2.0",
            },
          },
          results,
        },
      ],
    },
    null,
    2,
  );
}

function buildJunitSummary(
  scenario: CiStreamTraceScenario,
  breakerStatus: CiBreakerStatus,
  estimatedUsd: number,
): string {
  const isBreakerTrip = breakerStatus !== "PASS";
  const isBlock = breakerStatus === "PASS" && scenario.expectedVerdict === "BLOCK";
  const failures = isBlock ? 1 : 0;
  const errors = isBreakerTrip ? 1 : 0;
  const verdictTag = isBlock
    ? `    <failure type="${escapeXmlAttr(scenario.sampleDefectRuleId)}" message="${escapeXmlAttr(scenario.explanation)}" />\n`
    : "";
  const breakerTag = isBreakerTrip
    ? `    <error type="${escapeXmlAttr(breakerStatus)}" message="${escapeXmlAttr(`Halted at $${estimatedUsd.toFixed(4)} / ${scenario.simulatedTurns} turns / ${scenario.simulatedSeconds}s`)}" />\n`
    : "";

  return [
    `<testsuite name="code-factory-ci-gate" tests="2" failures="${failures}" errors="${errors}" time="${scenario.simulatedSeconds}">`,
    `  <testcase name="verdict-schema-and-status">${verdictTag ? `\n${verdictTag}  ` : ""}</testcase>`,
    `  <testcase name="circuit-breaker-turns-budget-time">${breakerTag ? `\n${breakerTag}  ` : ""}</testcase>`,
    `</testsuite>`,
  ].join("\n");
}

export function evaluateCiBudgetSarifLab(
  lab: CiBudgetSarifLab,
  config: CiBudgetSarifConfig,
): CiBudgetSarifEvaluation {
  const scenario =
    lab.scenarios.find((s) => s.id === config.scenarioId) ?? lab.scenarios[0];
  const estimatedUsd = estimateCiRunCostUsd(scenario);
  const safetyCompliant =
    config.sandboxEnabled && !config.dangerouslySkipPermissions;

  let breakerStatus: CiBreakerStatus = "PASS";
  let exitCode: 0 | 1 | 2 | 3 | 4 | 5 =
    scenario.expectedVerdict === "SHIP" ? 0 : 1;

  if (!safetyCompliant) {
    breakerStatus = "UNSAFE_CI_CONFIG";
    exitCode = 2;
  } else if (scenario.simulatedTurns > config.maxTurns) {
    breakerStatus = "CIRCUIT_BREAKER_MAX_TURNS";
    exitCode = 3;
  } else if (scenario.simulatedSeconds > config.maxSeconds) {
    breakerStatus = "CIRCUIT_BREAKER_TIMEOUT";
    exitCode = 4;
  } else if (estimatedUsd > config.maxBudgetUsd) {
    breakerStatus = "CIRCUIT_BREAKER_MAX_BUDGET";
    exitCode = 5;
  }

  const withinTargetCaps =
    config.maxTurns <= lab.targetMaxTurns &&
    config.maxBudgetUsd <= lab.targetMaxBudgetUsd;

  const healthyScenario =
    lab.scenarios.find((s) => s.expectedVerdict === "SHIP") ?? lab.scenarios[0];
  const healthyCost = estimateCiRunCostUsd(healthyScenario);
  const healthyScenarioPasses =
    healthyScenario.simulatedTurns <= config.maxTurns &&
    healthyScenario.simulatedSeconds <= config.maxSeconds &&
    healthyCost <= config.maxBudgetUsd;

  const runawayScenarios = lab.scenarios.filter(
    (s) =>
      s.simulatedTurns > lab.targetMaxTurns ||
      estimateCiRunCostUsd(s) > lab.targetMaxBudgetUsd,
  );
  const runawayCaught =
    runawayScenarios.length === 0 ||
    runawayScenarios.every(
      (s) =>
        s.simulatedTurns > config.maxTurns ||
        s.simulatedSeconds > config.maxSeconds ||
        estimateCiRunCostUsd(s) > config.maxBudgetUsd,
    );

  const passed =
    safetyCompliant &&
    withinTargetCaps &&
    healthyScenarioPasses &&
    runawayCaught;

  return {
    scenario,
    estimatedUsd,
    turnsUsed: scenario.simulatedTurns,
    secondsUsed: scenario.simulatedSeconds,
    exitCode,
    breakerStatus,
    sarifPreview: buildSarifPreview(scenario, breakerStatus, estimatedUsd, config),
    junitSummary: buildJunitSummary(scenario, breakerStatus, estimatedUsd),
    safetyCompliant,
    withinTargetCaps,
    healthyScenarioPasses,
    runawayCaught,
    passed,
  };
}

/* -------------------------------------------------------------------------- */
/* Image Brief Lab (spec visual-assets-spec.md §5.2, Course 11)               */
/* Pure deterministic grading using the byte-parity rule table copied from    */
/* skills/cf-visual-assets/resources/brief-lint-rules.json.                   */
/* -------------------------------------------------------------------------- */

export type ImageBriefAnatomySlot =
  | "subject"
  | "action"
  | "location"
  | "composition"
  | "style";

export interface BriefLintRuleEntry {
  id: string;
  severity: "error" | "warning";
  kind: "regex" | "lead-verb" | "tag-soup";
  pattern: string | null;
  flags: string;
  minSegments?: number;
  maxMeanWords?: number;
  message: string;
  fixHint: string;
}

export interface BriefLintRulesDoc {
  version: number;
  leadVerbs: readonly string[];
  rules: readonly BriefLintRuleEntry[];
}

export interface BriefLintFinding {
  code: string;
  severity: "error" | "warning";
  message: string;
  fixHint: string;
}

export interface AnatomyFragmentScore {
  id: string;
  expected: ImageBriefAnatomySlot;
  selected: string;
  correct: boolean;
}

export interface AnatomyScoreResult {
  correct: number;
  total: number;
  passed: boolean;
  perFragment: AnatomyFragmentScore[];
}

export interface SignoffCaseScore {
  id: string;
  expected: "lights-out" | "human-lit";
  selected: string;
  correct: boolean;
}

export interface SignoffScoreResult {
  correct: number;
  total: number;
  passed: boolean;
  perCase: SignoffCaseScore[];
}

export interface ImageBriefLabState {
  anatomyAnswers: Record<string, string>;
  rewriteText: string;
  signoffAnswers: Record<string, string>;
}

export interface ImageBriefLabEvaluation {
  anatomy: AnatomyScoreResult;
  rewriteFindings: BriefLintFinding[];
  rewriteHasText: boolean;
  rewritePassed: boolean;
  signoff: SignoffScoreResult;
  passed: boolean;
}

const DEFAULT_BRIEF_LINT_RULES = briefLintRulesData as BriefLintRulesDoc;

export function scoreAnatomy(
  fragments: readonly ImageBriefLab["anatomy"]["fragments"][number][],
  answers: Record<string, string>,
): AnatomyScoreResult {
  let correct = 0;
  const perFragment: AnatomyFragmentScore[] = fragments.map((frag) => {
    const selected = answers[frag.id] ?? "";
    const isCorrect = selected === frag.slot;
    if (isCorrect) correct += 1;
    return {
      id: frag.id,
      expected: frag.slot,
      selected,
      correct: isCorrect,
    };
  });

  const total = fragments.length;
  return {
    correct,
    total,
    passed: total > 0 && correct === total,
    perFragment,
  };
}

export function lintBriefText(
  text: string,
  rulesDoc: BriefLintRulesDoc = DEFAULT_BRIEF_LINT_RULES,
): BriefLintFinding[] {
  const trimmed = text.trim();
  if (!trimmed) return [];

  const leadVerbSet = new Set(
    rulesDoc.leadVerbs.map((verb) => verb.toLowerCase()),
  );
  const findings: BriefLintFinding[] = [];

  for (const rule of rulesDoc.rules) {
    let matched = false;
    if (rule.kind === "regex" && rule.pattern) {
      const regex = new RegExp(rule.pattern, rule.flags);
      matched = regex.test(trimmed);
    } else if (rule.kind === "lead-verb") {
      const firstWordMatch = /^([A-Za-z]+)/.exec(trimmed);
      const firstWord = firstWordMatch ? firstWordMatch[1].toLowerCase() : "";
      matched = !leadVerbSet.has(firstWord);
    } else if (rule.kind === "tag-soup") {
      const segments = trimmed
        .split(",")
        .map((segment) => segment.trim())
        .filter((segment) => segment.length > 0);
      const minSegments = rule.minSegments ?? 4;
      const maxMeanWords = rule.maxMeanWords ?? 3;
      if (segments.length >= minSegments) {
        const totalWords = segments.reduce(
          (sum, segment) => sum + segment.split(/\s+/).filter(Boolean).length,
          0,
        );
        matched = totalWords / segments.length <= maxMeanWords;
      }
    }

    if (matched) {
      findings.push({
        code: rule.id,
        severity: rule.severity,
        message: rule.message,
        fixHint: rule.fixHint,
      });
    }
  }

  return findings.sort((a, b) => a.code.localeCompare(b.code));
}

export function scoreSignoff(
  cases: readonly ImageBriefLab["signoff"]["cases"][number][],
  answers: Record<string, string>,
): SignoffScoreResult {
  let correct = 0;
  const perCase: SignoffCaseScore[] = cases.map((item) => {
    const selected = answers[item.id] ?? "";
    const isCorrect = selected === item.expected;
    if (isCorrect) correct += 1;
    return {
      id: item.id,
      expected: item.expected,
      selected,
      correct: isCorrect,
    };
  });

  const total = cases.length;
  return {
    correct,
    total,
    passed: total > 0 && correct === total,
    perCase,
  };
}

export function evaluateImageBriefLab(
  lab: ImageBriefLab,
  state: ImageBriefLabState,
): ImageBriefLabEvaluation {
  const anatomy = scoreAnatomy(lab.anatomy.fragments, state.anatomyAnswers);
  const rewriteHasText = state.rewriteText.trim().length > 0;
  const rewriteFindings = lintBriefText(state.rewriteText);
  const rewritePassed = rewriteHasText && rewriteFindings.length === 0;
  const signoff = scoreSignoff(lab.signoff.cases, state.signoffAnswers);

  return {
    anatomy,
    rewriteFindings,
    rewriteHasText,
    rewritePassed,
    signoff,
    passed: anatomy.passed && rewritePassed && signoff.passed,
  };
}

/* -------------------------------------------------------------------------- */
/* A11y Oracle Lab (spec a11y-runtime-gate §5.2, Course 13)                   */
/* -------------------------------------------------------------------------- */

export interface A11yHidingPrediction {
  inAccessibilityTree?: boolean | null;
  inTabOrder?: boolean | null;
}

export type A11yContrastDiagnosis = "pass" | "fail";
export type A11yTriageVerdict = "blocker" | "fix-next" | "needs-human";

export interface A11yOracleLabState {
  hidingAnswers: Record<string, A11yHidingPrediction>;
  contrastAnswers: Record<string, A11yContrastDiagnosis | null | undefined>;
  triageAnswers: Record<string, A11yTriageVerdict | null | undefined>;
}

export interface A11yHidingCaseResult {
  id: string;
  answered: boolean;
  correct: boolean;
  expectedInTree: boolean;
  expectedInTabOrder: boolean;
  selectedInTree: boolean | null;
  selectedInTabOrder: boolean | null;
}

export interface A11yContrastCaseResult {
  id: string;
  answered: boolean;
  correct: boolean;
  naiveRatio: number;
  compositeRatio: number;
  naivePassesAa: boolean;
  actualPassesAa: boolean;
  expectedDiagnosis: A11yContrastDiagnosis;
  selectedDiagnosis: A11yContrastDiagnosis | null;
  isD1Defect: boolean;
}

export interface A11yTriageItemResult {
  id: string;
  answered: boolean;
  correct: boolean;
  expectedVerdict: A11yTriageVerdict;
  selectedVerdict: A11yTriageVerdict | null;
}

export interface A11yOracleLabEvaluation {
  hidingResults: A11yHidingCaseResult[];
  contrastResults: A11yContrastCaseResult[];
  triageResults: A11yTriageItemResult[];
  hidingCorrect: number;
  contrastCorrect: number;
  triageCorrect: number;
  hidingPassed: boolean;
  contrastPassed: boolean;
  triagePassed: boolean;
  correctCount: number;
  totalCount: number;
  scorePercent: number;
  passed: boolean;
}

const WCAG_AA_NORMAL_TEXT_MIN = 4.5;

/**
 * Evaluates all three sections of the Course 13 `a11y-oracle-lab`:
 * 1) CSS hiding semantics (`inAccessibilityTree`, `inTabOrder`),
 * 2) Ancestor-composited contrast oracle vs. naive D1 contrast,
 * 3) Axe + Walker + Human triage verdicts.
 */
export function evaluateA11yOracleLab(
  lab: A11yOracleLab,
  state: A11yOracleLabState,
): A11yOracleLabEvaluation {
  const hidingResults: A11yHidingCaseResult[] = lab.hidingCases.map((item) => {
    const answer = state.hidingAnswers[item.id];
    const selectedInTree =
      typeof answer?.inAccessibilityTree === "boolean"
        ? answer.inAccessibilityTree
        : null;
    const selectedInTabOrder =
      typeof answer?.inTabOrder === "boolean" ? answer.inTabOrder : null;
    const answered = selectedInTree !== null && selectedInTabOrder !== null;
    const correct =
      answered &&
      selectedInTree === item.inAccessibilityTree &&
      selectedInTabOrder === item.inTabOrder;

    return {
      id: item.id,
      answered,
      correct,
      expectedInTree: item.inAccessibilityTree,
      expectedInTabOrder: item.inTabOrder,
      selectedInTree,
      selectedInTabOrder,
    };
  });

  const contrastResults: A11yContrastCaseResult[] = lab.contrastCases.map(
    (item) => {
      const textRgb = parseHexColor(item.textHex);
      const ancestorRgb = parseHexColor(item.ancestorBgHex);
      const fillRgb = parseHexColor(item.fillHex);

      let compositeRatio = item.naiveRatio;
      if (textRgb && ancestorRgb && fillRgb) {
        const compositedBg = compositeOver(fillRgb, item.fillAlpha, ancestorRgb);
        const lumText = relativeLuminance(textRgb);
        const lumBg = relativeLuminance(compositedBg);
        compositeRatio = Number(
          contrastFromLuminance(lumText, lumBg).toFixed(2),
        );
      }

      const naivePassesAa = item.naiveRatio >= WCAG_AA_NORMAL_TEXT_MIN;
      const actualPassesAa = compositeRatio >= WCAG_AA_NORMAL_TEXT_MIN;
      const expectedDiagnosis: A11yContrastDiagnosis = actualPassesAa
        ? "pass"
        : "fail";
      const selected = state.contrastAnswers[item.id] ?? null;
      const answered = selected === "pass" || selected === "fail";
      const correct = answered && selected === expectedDiagnosis;

      return {
        id: item.id,
        answered,
        correct,
        naiveRatio: item.naiveRatio,
        compositeRatio,
        naivePassesAa,
        actualPassesAa,
        expectedDiagnosis,
        selectedDiagnosis: answered ? selected : null,
        isD1Defect: naivePassesAa !== actualPassesAa,
      };
    },
  );

  const triageResults: A11yTriageItemResult[] = lab.triageItems.map((item) => {
    const selected = state.triageAnswers[item.id] ?? null;
    const answered =
      selected === "blocker" ||
      selected === "fix-next" ||
      selected === "needs-human";
    const correct = answered && selected === item.expectedVerdict;

    return {
      id: item.id,
      answered,
      correct,
      expectedVerdict: item.expectedVerdict,
      selectedVerdict: answered ? selected : null,
    };
  });

  const hidingCorrect = hidingResults.filter((r) => r.correct).length;
  const contrastCorrect = contrastResults.filter((r) => r.correct).length;
  const triageCorrect = triageResults.filter((r) => r.correct).length;

  const hidingPassed =
    hidingResults.length > 0 && hidingCorrect === hidingResults.length;
  const contrastPassed =
    contrastResults.length > 0 && contrastCorrect === contrastResults.length;
  const triagePassed =
    triageResults.length > 0 && triageCorrect === triageResults.length;

  const totalCount =
    hidingResults.length + contrastResults.length + triageResults.length;
  const correctCount = hidingCorrect + contrastCorrect + triageCorrect;
  const scorePercent =
    totalCount > 0 ? Math.round((correctCount / totalCount) * 100) : 0;

  return {
    hidingResults,
    contrastResults,
    triageResults,
    hidingCorrect,
    contrastCorrect,
    triageCorrect,
    hidingPassed,
    contrastPassed,
    triagePassed,
    correctCount,
    totalCount,
    scorePercent,
    passed: hidingPassed && contrastPassed && triagePassed,
  };
}

export type NativeTriageVerdict = "keep" | "drop";

export interface BaselinePolicyConfig {
  target: "widely-available" | "newly-available";
  maxFallbackLines: number;
  allowPolyfills: boolean;
}

export type BaselinePolicyDecision =
  | "ship-native"
  | "ship-with-fallback"
  | "reject-or-redesign";

export interface NativeTriageCaseResult {
  id: string;
  answered: boolean;
  correct: boolean;
  expectedVerdict: NativeTriageVerdict;
  selectedVerdict: NativeTriageVerdict | null;
}

export interface BaselinePolicyScenarioResult {
  id: string;
  feature: string;
  decision: BaselinePolicyDecision;
  reason: string;
}

export interface NativeTriageEvaluation {
  caseResults: NativeTriageCaseResult[];
  policyResults: BaselinePolicyScenarioResult[];
  correctCount: number;
  totalCases: number;
  scorePercent: number;
  passed: boolean;
}

export function evaluateBaselinePolicyScenario(
  scenario: NativeTriageLab["policyScenarios"][number],
  config: BaselinePolicyConfig,
): BaselinePolicyScenarioResult {
  if (scenario.baselineStatus === "widely-available") {
    return {
      id: scenario.id,
      feature: scenario.feature,
      decision: "ship-native",
      reason: "Baseline Widely available requires zero fallback or polyfill.",
    };
  }
  if (
    scenario.baselineStatus === "newly-available" &&
    config.target === "newly-available" &&
    scenario.fallbackLines === 0 &&
    !scenario.requiresExternalPolyfill
  ) {
    return {
      id: scenario.id,
      feature: scenario.feature,
      decision: "ship-native",
      reason: "Allowed directly under a Baseline Newly available project policy.",
    };
  }
  if (scenario.requiresExternalPolyfill && !config.allowPolyfills) {
    return {
      id: scenario.id,
      feature: scenario.feature,
      decision: "reject-or-redesign",
      reason: "Policy forbids external polyfill dependencies.",
    };
  }
  if (scenario.fallbackLines > config.maxFallbackLines) {
    return {
      id: scenario.id,
      feature: scenario.feature,
      decision: "reject-or-redesign",
      reason: `Fallback (${scenario.fallbackLines} lines) exceeds ${config.maxFallbackLines}-line budget.`,
    };
  }
  return {
    id: scenario.id,
    feature: scenario.feature,
    decision: "ship-with-fallback",
    reason: `Feature-detected with ${scenario.fallbackLines}-line custom fallback within policy.`,
  };
}

export function evaluateNativeTriageLab(
  lab: Pick<NativeTriageLab, "cases" | "policyScenarios">,
  selections: Record<string, NativeTriageVerdict | undefined>,
  policyConfig: BaselinePolicyConfig,
): NativeTriageEvaluation {
  const caseResults: NativeTriageCaseResult[] = lab.cases.map((item) => {
    const selected = selections[item.id];
    const answered = selected === "keep" || selected === "drop";
    const correct = answered && selected === item.expectedVerdict;
    return {
      id: item.id,
      answered,
      correct,
      expectedVerdict: item.expectedVerdict,
      selectedVerdict: answered ? selected : null,
    };
  });

  const policyResults = lab.policyScenarios.map((scenario) =>
    evaluateBaselinePolicyScenario(scenario, policyConfig),
  );
  const correctCount = caseResults.filter((r) => r.correct).length;
  const totalCases = caseResults.length;
  const scorePercent =
    totalCases > 0 ? Math.round((correctCount / totalCases) * 100) : 0;

  return {
    caseResults,
    policyResults,
    correctCount,
    totalCases,
    scorePercent,
    passed: totalCases > 0 && correctCount === totalCases,
  };
}
