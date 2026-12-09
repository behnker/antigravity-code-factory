import fs from "node:fs";
import path from "node:path";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { InteractiveMicroLab } from "@/components/InteractiveMicroLab";
import { VideoStage } from "@/components/VideoStage";
import {
  classifyWcagContrast,
  computeContrastRatio,
  estimateCiRunCostUsd,
  evaluateCiBudgetSarifLab,
  evaluateContextBudget,
  evaluateLoopAutonomy,
  evaluateScenarioDrill,
  evaluateSwarmPartition,
  evaluateWebsiteFactoryLab,
  findActiveChapterForTime,
  parseHexColor,
} from "@/lib/micro-lab-engine";
import {
  createDefaultProgress,
  parseImportedProgress,
} from "@/lib/prompt-engine";
import {
  CourseSchema,
  type CiBudgetSarifLab,
  type ContextBudgetLab,
  type LoopAutonomyLab,
  type ScenarioDrillLab,
  type SwarmPartitionLab,
  type WebsiteFactoryLab,
} from "@/lib/schemas";

const COURSES_ROOT = path.resolve(process.cwd(), "content", "courses");
const PUBLIC_ROOT = path.resolve(process.cwd(), "public");

function loadAllCourseBundles() {
  return fs
    .readdirSync(COURSES_ROOT)
    .map((slug) => {
      const jsonPath = path.join(COURSES_ROOT, slug, "course.json");
      if (!fs.existsSync(jsonPath)) return null;
      return CourseSchema.parse(JSON.parse(fs.readFileSync(jsonPath, "utf8")));
    })
    .filter((c): c is NonNullable<typeof c> => c !== null)
    .sort((a, b) => a.number - b.number);
}

describe("micro-lab-engine pure functions", () => {
  it("computes W3C sRGB contrast ratios and WCAG grades accurately", () => {
    expect(parseHexColor("invalid")).toBeNull();
    expect(computeContrastRatio("bad", "#ffffff")).toBe(1);

    // Real GT-Alpaca Pass 1 fail vs Pass 2 AAA pass
    const pass1Fail = computeContrastRatio("#0F5E57", "#140F0D");
    expect(pass1Fail).toBeLessThan(4.5);
    expect(classifyWcagContrast(pass1Fail)).toBe("FAIL");

    const pass2Dark = computeContrastRatio("#6EE7D8", "#140F0D");
    expect(pass2Dark).toBeGreaterThanOrEqual(7);
    expect(classifyWcagContrast(pass2Dark)).toBe("AAA");

    expect(classifyWcagContrast(5.2)).toBe("AA");
  });

  it("finds the active video chapter deterministically from currentTime", () => {
    const chapters = [
      { id: "c1", title: "Ch 1", timestampSeconds: 0, summary: "Start" },
      { id: "c2", title: "Ch 2", timestampSeconds: 5, summary: "Mid" },
      { id: "c3", title: "Ch 3", timestampSeconds: 12, summary: "End" },
    ];
    expect(findActiveChapterForTime([], 5)).toBeNull();
    expect(findActiveChapterForTime(chapters, -1)?.id).toBe("c1");
    expect(findActiveChapterForTime(chapters, 4.2)?.id).toBe("c1");
    expect(findActiveChapterForTime(chapters, 5.0)?.id).toBe("c2");
    expect(findActiveChapterForTime(chapters, 14.5)?.id).toBe("c3");
  });

  it("evaluates scenario-drill, context-budget, loop-autonomy, swarm-partition, and website-factory labs", () => {
    const courses = loadAllCourseBundles();

    // Scenario drill (Course 00)
    const c00Lab = courses.find((c) => c.number === 0)?.microLab as ScenarioDrillLab;
    expect(c00Lab.kind).toBe("scenario-drill");
    expect(evaluateScenarioDrill(c00Lab, {}).passed).toBe(false);
    const allCorrect = Object.fromEntries(
      c00Lab.scenarios.map((s) => [
        s.id,
        s.options.find((o) => o.isCorrect)!.id,
      ]),
    );
    expect(evaluateScenarioDrill(c00Lab, allCorrect).passed).toBe(true);

    // Context budget (Course 03)
    const c03Lab = courses.find((c) => c.number === 3)?.microLab as ContextBudgetLab;
    expect(c03Lab.kind).toBe("context-budget");
    expect(evaluateContextBudget(c03Lab, {}).passed).toBe(false);
    const optimalPlacements = Object.fromEntries(
      c03Lab.modules.map((m) => [m.id, m.recommendedPlacement]),
    );
    const budgetEval = evaluateContextBudget(c03Lab, optimalPlacements);
    expect(budgetEval.withinBudget).toBe(true);
    expect(budgetEval.passed).toBe(true);

    // Loop autonomy (Course 04)
    const c04Lab = courses.find((c) => c.number === 4)?.microLab as LoopAutonomyLab;
    expect(c04Lab.kind).toBe("loop-autonomy");
    expect(evaluateLoopAutonomy(c04Lab, {}, 7, false).verdict).toBe("dark-factory-risk");
    const optimalModes = Object.fromEntries(
      c04Lab.tasks.map((t) => [t.id, t.expectedMode]),
    );
    const loopEval = evaluateLoopAutonomy(c04Lab, optimalModes, 4, true);
    expect(loopEval.verdict).toBe("lit-factory");
    expect(loopEval.passed).toBe(true);

    // Swarm partition (Course 07)
    const c07Lab = courses.find((c) => c.number === 7)?.microLab as SwarmPartitionLab;
    expect(c07Lab.kind).toBe("swarm-partition");
    expect(evaluateSwarmPartition(c07Lab, {}).collisionPaths.length).toBeGreaterThan(0);
    const cleanOwners = Object.fromEntries(
      c07Lab.files.map((f) => [f.id, [f.recommendedWorker]]),
    );
    expect(evaluateSwarmPartition(c07Lab, cleanOwners).passed).toBe(true);

    // Website factory lab (Course 08)
    const c08Lab = courses.find((c) => c.number === 8)?.microLab as WebsiteFactoryLab;
    expect(c08Lab.kind).toBe("website-factory-lab");
    expect(
      evaluateWebsiteFactoryLab(c08Lab, "pass1-dark-fail", [], ["ssr-h1-copy"]).passed,
    ).toBe(false);
    const passEval = evaluateWebsiteFactoryLab(
      c08Lab,
      "pass2-dark-aaa",
      c08Lab.glbOptimizations.map((o) => o.id),
      c08Lab.geoChecks.map((g) => g.id),
    );
    expect(passEval.contrastPass).toBe(true);
    expect(passEval.glbPass).toBe(true);
    expect(passEval.geoPass).toBe(true);
    expect(passEval.passed).toBe(true);
  });

  it("evaluates ci-budget-sarif lab across pricing, unsafe flags, turn/timeout/budget breakers, SARIF 2.1.0, JUnit XML escaping, and passing caps", () => {
    const courses = loadAllCourseBundles();
    const c09Lab = courses.find((c) => c.number === 9)?.microLab as CiBudgetSarifLab;
    expect(c09Lab).toBeDefined();
    expect(c09Lab.kind).toBe("ci-budget-sarif");

    // 1. Deterministic cost calculation including cacheRead clamping & gemini-4-neon rates
    const healthyScenario = c09Lab.scenarios.find((s) => s.id === "healthy-pr-ship")!;
    const runawayScenario = c09Lab.scenarios.find((s) => s.id === "runaway-budget-spike")!;
    expect(estimateCiRunCostUsd(healthyScenario)).toBeCloseTo(0.0495, 4);
    expect(estimateCiRunCostUsd(runawayScenario)).toBeCloseTo(3.0125, 4);
    expect(
      estimateCiRunCostUsd({
        model: "gemini-4-neon",
        inputTokens: 100_000,
        cacheReadTokens: 200_000, // exceeds inputTokens -> uncached clamps to 0
        outputTokens: 50_000,
        thinkingTokens: 50_000,
      }),
    ).toBeCloseTo(1.0625, 4);

    // 2. Default loose caps (20 turns, $4.00) -> withinTargetCaps false, lab not yet passed
    const defaultEval = evaluateCiBudgetSarifLab(c09Lab, {
      scenarioId: c09Lab.defaultScenarioId,
      maxTurns: c09Lab.defaultMaxTurns,
      maxSeconds: c09Lab.defaultMaxSeconds,
      maxBudgetUsd: c09Lab.defaultMaxBudgetUsd,
      sandboxEnabled: true,
      dangerouslySkipPermissions: false,
    });
    expect(defaultEval.breakerStatus).toBe("PASS");
    expect(defaultEval.exitCode).toBe(0);
    expect(defaultEval.withinTargetCaps).toBe(false);
    expect(defaultEval.passed).toBe(false);
    const defaultSarif = JSON.parse(defaultEval.sarifPreview);
    expect(defaultSarif.version).toBe("2.1.0");
    expect(defaultSarif.runs[0].results).toEqual([]);
    expect(defaultEval.junitSummary).toContain('failures="0" errors="0"');

    // 3. Target passing state (<= 12 turns, <= $1.50 USD, --sandbox ON, skip-perms OFF)
    const passingEval = evaluateCiBudgetSarifLab(c09Lab, {
      scenarioId: "healthy-pr-ship",
      maxTurns: 12,
      maxSeconds: 300,
      maxBudgetUsd: 1.5,
      sandboxEnabled: true,
      dangerouslySkipPermissions: false,
    });
    expect(passingEval.breakerStatus).toBe("PASS");
    expect(passingEval.exitCode).toBe(0);
    expect(passingEval.safetyCompliant).toBe(true);
    expect(passingEval.withinTargetCaps).toBe(true);
    expect(passingEval.healthyScenarioPasses).toBe(true);
    expect(passingEval.runawayCaught).toBe(true);
    expect(passingEval.passed).toBe(true);

    // 4. Security defect BLOCK within caps -> exit 1 + SARIF location + JUnit <failure>
    const blockEval = evaluateCiBudgetSarifLab(c09Lab, {
      scenarioId: "security-defect-block",
      maxTurns: 12,
      maxSeconds: 300,
      maxBudgetUsd: 1.5,
      sandboxEnabled: true,
      dangerouslySkipPermissions: false,
    });
    expect(blockEval.breakerStatus).toBe("PASS");
    expect(blockEval.exitCode).toBe(1);
    expect(blockEval.passed).toBe(true);
    const blockSarif = JSON.parse(blockEval.sarifPreview);
    expect(blockSarif.runs[0].results).toHaveLength(1);
    expect(blockSarif.runs[0].results[0].ruleId).toBe("CF-SEC-001");
    expect(
      blockSarif.runs[0].results[0].locations[0].physicalLocation.artifactLocation.uri,
    ).toBe("src/app/api/orders/route.ts");
    expect(blockEval.junitSummary).toContain('failures="1" errors="0"');
    expect(blockEval.junitSummary).toContain('<failure type="CF-SEC-001"');

    // 5. Unsafe CI configs (--sandbox OFF or dangerouslySkipPermissions ON) -> exit 2 + CF-CI-SANDBOX
    const sandboxOff = evaluateCiBudgetSarifLab(c09Lab, {
      scenarioId: "healthy-pr-ship",
      maxTurns: 12,
      maxSeconds: 300,
      maxBudgetUsd: 1.5,
      sandboxEnabled: false,
      dangerouslySkipPermissions: false,
    });
    expect(sandboxOff.breakerStatus).toBe("UNSAFE_CI_CONFIG");
    expect(sandboxOff.exitCode).toBe(2);
    expect(sandboxOff.safetyCompliant).toBe(false);
    expect(sandboxOff.passed).toBe(false);
    expect(JSON.parse(sandboxOff.sarifPreview).runs[0].results[0].ruleId).toBe("CF-CI-SANDBOX");
    expect(sandboxOff.junitSummary).toContain('<error type="UNSAFE_CI_CONFIG"');

    const skipPermsOn = evaluateCiBudgetSarifLab(c09Lab, {
      scenarioId: "healthy-pr-ship",
      maxTurns: 12,
      maxSeconds: 300,
      maxBudgetUsd: 1.5,
      sandboxEnabled: true,
      dangerouslySkipPermissions: true,
    });
    expect(skipPermsOn.breakerStatus).toBe("UNSAFE_CI_CONFIG");
    expect(skipPermsOn.exitCode).toBe(2);
    expect(skipPermsOn.passed).toBe(false);

    // 6. Circuit breaker: MAX_TURNS -> exit 3 + CF-CI-TURNS
    const turnsTrip = evaluateCiBudgetSarifLab(c09Lab, {
      scenarioId: "runaway-budget-spike",
      maxTurns: 12,
      maxSeconds: 400,
      maxBudgetUsd: 5,
      sandboxEnabled: true,
      dangerouslySkipPermissions: false,
    });
    expect(turnsTrip.breakerStatus).toBe("CIRCUIT_BREAKER_MAX_TURNS");
    expect(turnsTrip.exitCode).toBe(3);
    expect(JSON.parse(turnsTrip.sarifPreview).runs[0].results[0].ruleId).toBe("CF-CI-TURNS");
    expect(turnsTrip.junitSummary).toContain('errors="1"');

    // 7. Circuit breaker: TIMEOUT -> exit 4 + CF-CI-TIMEOUT
    const timeoutTrip = evaluateCiBudgetSarifLab(c09Lab, {
      scenarioId: "runaway-budget-spike",
      maxTurns: 25,
      maxSeconds: 200,
      maxBudgetUsd: 5,
      sandboxEnabled: true,
      dangerouslySkipPermissions: false,
    });
    expect(timeoutTrip.breakerStatus).toBe("CIRCUIT_BREAKER_TIMEOUT");
    expect(timeoutTrip.exitCode).toBe(4);
    expect(JSON.parse(timeoutTrip.sarifPreview).runs[0].results[0].ruleId).toBe("CF-CI-TIMEOUT");

    // 8. Circuit breaker: MAX_BUDGET -> exit 5 + CF-CI-BUDGET
    const budgetTrip = evaluateCiBudgetSarifLab(c09Lab, {
      scenarioId: "runaway-budget-spike",
      maxTurns: 25,
      maxSeconds: 600,
      maxBudgetUsd: 1.5,
      sandboxEnabled: true,
      dangerouslySkipPermissions: false,
    });
    expect(budgetTrip.breakerStatus).toBe("CIRCUIT_BREAKER_MAX_BUDGET");
    expect(budgetTrip.exitCode).toBe(5);
    expect(JSON.parse(budgetTrip.sarifPreview).runs[0].results[0].ruleId).toBe("CF-CI-BUDGET");

    // 9. Boundary: unknown scenarioId falls back to scenarios[0], too-tight caps fail healthyScenarioPasses, XML escaping works
    const fallbackEval = evaluateCiBudgetSarifLab(
      {
        ...c09Lab,
        scenarios: [
          {
            ...c09Lab.scenarios[1],
            explanation: 'Escapes <tag> & "quotes" cleanly',
          },
          c09Lab.scenarios[1],
        ],
      },
      {
        scenarioId: "non-existent-id",
        maxTurns: 12,
        maxSeconds: 300,
        maxBudgetUsd: 1.5,
        sandboxEnabled: true,
        dangerouslySkipPermissions: false,
      },
    );
    expect(fallbackEval.scenario.id).toBe("security-defect-block");
    expect(fallbackEval.junitSummary).toContain(
      "Escapes &lt;tag&gt; &amp; &quot;quotes&quot; cleanly",
    );

    const tooTight = evaluateCiBudgetSarifLab(c09Lab, {
      scenarioId: "healthy-pr-ship",
      maxTurns: 4,
      maxSeconds: 300,
      maxBudgetUsd: 1.5,
      sandboxEnabled: true,
      dangerouslySkipPermissions: false,
    });
    expect(tooTight.healthyScenarioPasses).toBe(false);
    expect(tooTight.passed).toBe(false);
  });
});

describe("LearnerProgress backwards compatibility for completedLabIds", () => {
  it("defaults completedLabIds to [] when importing pre-v3.0.1 progress JSON", () => {
    const legacyJson = JSON.stringify({
      schemaVersion: 1,
      completedStepIds: ["step-1"],
      bookmarkedPromptIds: [],
      promptVariableValues: {},
      activeHarnessMode: "code-factory-v3",
      learningDepthMode: "eli5",
      updatedAt: "2026-11-24T00:00:00.000Z",
    });
    const imported = parseImportedProgress(legacyJson);
    expect(imported.ok).toBe(true);
    if (imported.ok) {
      expect(imported.data.completedLabIds).toEqual([]);
    }
    expect(createDefaultProgress("2026-11-26T00:00:00.000Z").completedLabIds).toEqual([]);
  });
});

describe("VideoStage poster & live timeupdate chapter sync", () => {
  it("renders allowlisted poster image and syncs active chapter on timeupdate", () => {
    render(
      <VideoStage
        video={{
          title: "Test Course Explainer",
          durationLabel: "00:24",
          provider: "mp4",
          embedUrl: "/media/zero-to-one-foundations-explainer.mp4",
          posterSrc: "/media/illustrations/zero-to-one-foundations-studio.jpg",
          chapters: [
            { id: "ch1", title: "Chapter One", timestampSeconds: 0, summary: "First" },
            { id: "ch2", title: "Chapter Two", timestampSeconds: 10, summary: "Second" },
          ],
        }}
      />,
    );

    const videoEl = screen.getByTestId("video-player") as HTMLVideoElement;
    expect(videoEl.getAttribute("poster")).toBe(
      "/media/illustrations/zero-to-one-foundations-studio.jpg",
    );

    const ch2Btn = screen.getByRole("button", { name: /Chapter Two/i });
    expect(ch2Btn.getAttribute("aria-current")).toBeNull();

    Object.defineProperty(videoEl, "currentTime", {
      writable: true,
      value: 11.2,
    });
    fireEvent.timeUpdate(videoEl);
    expect(ch2Btn.getAttribute("aria-current")).toBe("true");
  });
});

describe("InteractiveMicroLab UI rendering & completion persistence", () => {
  it("completes ScenarioDrill, ContextBudget, LoopAutonomy, SwarmPartition, and WebsiteFactory labs interactively", () => {
    const courses = loadAllCourseBundles();

    // 1. Scenario drill (Course 00)
    const onComplete0 = vi.fn();
    const lab0 = courses.find((c) => c.number === 0)!.microLab as ScenarioDrillLab;
    const { unmount: unmount0 } = render(
      <InteractiveMicroLab
        lab={lab0}
        learningDepthMode="eli5"
        isCompleted={false}
        onMarkComplete={onComplete0}
      />,
    );
    for (const s of lab0.scenarios) {
      const correct = s.options.find((o) => o.isCorrect)!;
      fireEvent.click(screen.getByRole("button", { name: correct.label }));
    }
    expect(onComplete0).toHaveBeenCalledWith(lab0.id);
    fireEvent.click(screen.getByRole("button", { name: /Reset Lab/i }));
    unmount0();

    // 2. Context budget (Course 03)
    const onComplete3 = vi.fn();
    const lab3 = courses.find((c) => c.number === 3)!.microLab as ContextBudgetLab;
    const { unmount: unmount3 } = render(
      <InteractiveMicroLab
        lab={lab3}
        learningDepthMode="pro"
        isCompleted={false}
        onMarkComplete={onComplete3}
      />,
    );
    const skillButtons = screen.getAllByRole("button", { name: "Skill (On-Demand)" });
    fireEvent.click(skillButtons[3]);
    fireEvent.click(skillButtons[4]);
    expect(onComplete3).toHaveBeenCalledWith(lab3.id);
    unmount3();

    // 3. Loop autonomy (Course 04)
    const onComplete4 = vi.fn();
    const lab4 = courses.find((c) => c.number === 4)!.microLab as LoopAutonomyLab;
    const { unmount: unmount4 } = render(
      <InteractiveMicroLab
        lab={lab4}
        learningDepthMode="pro"
        isCompleted={false}
        onMarkComplete={onComplete4}
      />,
    );
    fireEvent.change(screen.getByLabelText("Active Concurrent Loops"), {
      target: { value: "4" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Self-Graded/i }));
    const humanLitButtons = screen.getAllByRole("button", { name: "Human-Lit" });
    const lightsOutButtons = screen.getAllByRole("button", { name: "Lights-Out" });
    fireEvent.click(humanLitButtons[1]);
    fireEvent.click(lightsOutButtons[2]);
    fireEvent.click(humanLitButtons[3]);
    expect(onComplete4).toHaveBeenCalledWith(lab4.id);
    unmount4();

    // 4. Swarm partition (Course 07)
    const onComplete7 = vi.fn();
    const lab7 = courses.find((c) => c.number === 7)!.microLab as SwarmPartitionLab;
    const { unmount: unmount7 } = render(
      <InteractiveMicroLab
        lab={lab7}
        learningDepthMode="pro"
        isCompleted={false}
        onMarkComplete={onComplete7}
      />,
    );
    const frontendButtons = screen.getAllByRole("button", { name: "@frontend" });
    const verifierButtons = screen.getAllByRole("button", { name: "@verifier" });
    fireEvent.click(frontendButtons[0]); // remove collision on schemas.ts
    fireEvent.click(verifierButtons[2]); // remove verifier write on InteractiveMicroLab.tsx
    expect(onComplete7).toHaveBeenCalledWith(lab7.id);
    unmount7();

    // 5. Website factory lab (Course 08)
    const onComplete8 = vi.fn();
    const lab8 = courses.find((c) => c.number === 8)!.microLab as WebsiteFactoryLab;
    const { unmount: unmount8 } = render(
      <InteractiveMicroLab
        lab={lab8}
        learningDepthMode="pro"
        isCompleted={false}
        onMarkComplete={onComplete8}
      />,
    );
    expect(screen.getByTestId("wcag-ratio-badge").textContent).toContain("FAIL");
    fireEvent.click(screen.getByRole("button", { name: /Pass 2 SHIP · Dark primary-text/i }));
    fireEvent.click(screen.getByRole("button", { name: /Meshopt/i }));
    fireEvent.click(screen.getByRole("button", { name: /1024px WebP/i }));
    fireEvent.click(screen.getByRole("button", { name: /Connected JSON-LD/i }));
    fireEvent.click(screen.getByRole("button", { name: /Permissive AI robots\.txt/i }));
    expect(onComplete8).toHaveBeenCalledWith(lab8.id);
    unmount8();
  });

  it("renders CiBudgetSarifLabView interactively: exercises --sandbox OFF, skip-perms DANGER, runaway turn/timeout/budget breakers, SARIF/JUnit tabs, passing state & Reset", () => {
    const courses = loadAllCourseBundles();
    const onComplete9 = vi.fn();
    const lab9 = courses.find((c) => c.number === 9)!.microLab as CiBudgetSarifLab;
    expect(lab9.kind).toBe("ci-budget-sarif");

    const { rerender, unmount } = render(
      <InteractiveMicroLab
        lab={lab9}
        learningDepthMode="pro"
        isCompleted={false}
        onMarkComplete={onComplete9}
      />,
    );

    expect(screen.getByTestId("ci-budget-sarif-lab")).toBeInTheDocument();
    expect(screen.getByTestId("ci-breaker-status-badge")).toHaveTextContent("PASS · EXIT 0");
    expect(screen.getByTestId("ci-budget-sarif-verdict")).toHaveTextContent(
      /Tighten caps to <= 12 turns/i,
    );
    expect(onComplete9).not.toHaveBeenCalled();

    // 1. Toggle --sandbox OFF -> UNSAFE_CI_CONFIG · EXIT 2 + SARIF CF-CI-SANDBOX
    const sandboxBtn = screen.getByRole("button", { name: /--sandbox:/i });
    fireEvent.click(sandboxBtn);
    expect(sandboxBtn).toHaveTextContent("--sandbox: OFF");
    expect(screen.getByTestId("ci-breaker-status-badge")).toHaveTextContent(
      "UNSAFE_CI_CONFIG · EXIT 2",
    );
    expect(screen.getByTestId("ci-report-preview")).toHaveTextContent("CF-CI-SANDBOX");
    expect(screen.getByTestId("ci-budget-sarif-verdict")).toHaveTextContent(/UNSAFE CI CONFIG/i);
    // Restore --sandbox ON
    fireEvent.click(sandboxBtn);
    expect(sandboxBtn).toHaveTextContent("--sandbox: ON");

    // 2. Toggle skip-perms ON -> UNSAFE_CI_CONFIG · EXIT 2
    const skipPermsBtn = screen.getByRole("button", { name: /skip-perms:/i });
    fireEvent.click(skipPermsBtn);
    expect(skipPermsBtn).toHaveTextContent("skip-perms: DANGER");
    expect(screen.getByTestId("ci-breaker-status-badge")).toHaveTextContent(
      "UNSAFE_CI_CONFIG · EXIT 2",
    );
    fireEvent.click(skipPermsBtn);
    expect(skipPermsBtn).toHaveTextContent("skip-perms: OFF");

    // 3. Switch to Runaway Retry Loop scenario and verify budget, timeout, and turn circuit breakers
    fireEvent.click(screen.getByRole("button", { name: /Runaway Retry Loop/i }));
    const turnsSlider = screen.getByLabelText("--max-turns");
    const secondsSlider = screen.getByLabelText("--max-seconds");
    const budgetSlider = screen.getByLabelText("--max-budget-usd");

    // Trip budget breaker first (turns=20 >= 18, seconds=450 >= 360, budget=$1.50 < $3.01)
    fireEvent.change(budgetSlider, { target: { value: "1.5" } });
    expect(screen.getByTestId("ci-breaker-status-badge")).toHaveTextContent(
      "CIRCUIT_BREAKER_MAX_BUDGET · EXIT 5",
    );
    expect(screen.getByTestId("ci-report-preview")).toHaveTextContent("CF-CI-BUDGET");

    // Trip timeout breaker (seconds=240 < 360)
    fireEvent.change(secondsSlider, { target: { value: "240" } });
    expect(screen.getByTestId("ci-breaker-status-badge")).toHaveTextContent(
      "CIRCUIT_BREAKER_TIMEOUT · EXIT 4",
    );
    expect(screen.getByTestId("ci-report-preview")).toHaveTextContent("CF-CI-TIMEOUT");

    // Switch preview tab to JUnit XML & back to SARIF 2.1.0
    const junitTab = screen.getByRole("button", { name: "JUnit XML" });
    const sarifTab = screen.getByRole("button", { name: "SARIF 2.1.0" });
    fireEvent.click(junitTab);
    expect(junitTab).toHaveAttribute("aria-pressed", "true");
    expect(sarifTab).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByTestId("ci-report-preview")).toHaveTextContent(
      '<testsuite name="code-factory-ci-gate"',
    );
    expect(screen.getByTestId("ci-report-preview")).toHaveTextContent("CIRCUIT_BREAKER_TIMEOUT");

    fireEvent.click(sarifTab);
    expect(sarifTab).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("ci-report-preview")).toHaveTextContent('"version": "2.1.0"');

    // 4. Tighten --max-turns to 12 -> trips MAX_TURNS on runaway scenario AND achieves target passing state!
    fireEvent.change(turnsSlider, { target: { value: "12" } });
    expect(screen.getByTestId("ci-breaker-status-badge")).toHaveTextContent(
      "CIRCUIT_BREAKER_MAX_TURNS · EXIT 3",
    );
    expect(screen.getByTestId("ci-budget-sarif-verdict")).toHaveTextContent(/PR GATE ARMED/i);
    expect(onComplete9).toHaveBeenCalledWith(lab9.id);

    // 5. Verify ELI5 mode renders eli5Label on scenario buttons
    rerender(
      <InteractiveMicroLab
        lab={lab9}
        learningDepthMode="eli5"
        isCompleted={true}
        onMarkComplete={onComplete9}
      />,
    );
    expect(
      screen.getByRole("button", { name: /Normal Clean Pull Request/i }),
    ).toBeInTheDocument();

    // 6. Reset Lab restores loose default caps cleanly
    fireEvent.click(screen.getByRole("button", { name: /Reset Lab/i }));
    expect(screen.getByTestId("ci-breaker-status-badge")).toHaveTextContent("PASS · EXIT 0");
    unmount();
  });
});

describe("All 16 Course Bundles — MP4 Media Assets & Micro-Lab Coverage", () => {
  it("verifies Courses 00–09 & 11 have playable MP4 files and posters on disk, Courses 10 & 12–15 are coming_soon, and Courses 00–05, 07–15 include Micro-Labs", () => {
    const courses = loadAllCourseBundles();
    // Course 15 design-archaeology appended: 15 -> 16 courses.
    expect(courses).toHaveLength(16);
    expect(courses.map((c) => c.number)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]);

    for (const course of courses) {
      // v3.3.0 (spec design-md-integration §5.1): Course 10 ships with "no video"; the exception is
      // limited to slug design-contracts and must be exactly the coming_soon empty state.
      if (course.slug === "design-contracts") {
        expect(course.number).toBe(10);
        expect(course.video.provider).toBe("coming_soon");
        expect(course.video.embedUrl).toBeUndefined();
        expect(course.microLab?.kind).toBe("glass-contrast-lab");
        continue;
      }
      // v3.5.0 (spec frontend-craft-spec §5.1 & §10.3): Course 12 ships with "no video" (coming_soon)
      // and reuses the scenario-drill micro-lab kind (id: spot-the-slop).
      if (course.slug === "design-taste") {
        expect(course.number).toBe(12);
        expect(course.video.provider).toBe("coming_soon");
        expect(course.video.embedUrl).toBeUndefined();
        expect(course.microLab?.kind).toBe("scenario-drill");
        expect(course.microLab?.id).toBe("spot-the-slop");
        continue;
      }
      // v3.6.0 (spec a11y-runtime-gate-spec §5.1): Course 13 ships with "no video" (coming_soon)
      // and uses the dedicated a11y-oracle-lab micro-lab kind (id: accessible-by-default-a11y-lab).
      if (course.slug === "accessible-by-default") {
        expect(course.number).toBe(13);
        expect(course.video.provider).toBe("coming_soon");
        expect(course.video.embedUrl).toBeUndefined();
        expect(course.microLab?.kind).toBe("a11y-oracle-lab");
        expect(course.microLab?.id).toBe("accessible-by-default-a11y-lab");
        continue;
      }
      // v3.7.0 (spec modern-web-guidance-integration-spec §3.4): Course 14 ships with "no video" (coming_soon)
      // and uses the dedicated native-triage-lab micro-lab kind (id: native-first-web-triage-lab).
      if (course.slug === "native-first-web") {
        expect(course.number).toBe(14);
        expect(course.video.provider).toBe("coming_soon");
        expect(course.video.embedUrl).toBeUndefined();
        expect(course.microLab?.kind).toBe("native-triage-lab");
        expect(course.microLab?.id).toBe("native-first-web-triage-lab");
        continue;
      }
      // Follow-up ADR-0015 (spec design-archaeology-course-spec.md): Course 15 ships with "no video" (coming_soon)
      // and reuses the scenario-drill micro-lab kind (id: design-archaeology-drill).
      if (course.slug === "design-archaeology") {
        expect(course.number).toBe(15);
        expect(course.video.provider).toBe("coming_soon");
        expect(course.video.embedUrl).toBeUndefined();
        expect(course.microLab?.kind).toBe("scenario-drill");
        expect(course.microLab?.id).toBe("design-archaeology-drill");
        continue;
      }
      expect(course.video.provider).toBe("mp4");
      expect(course.video.embedUrl).toBeTruthy();
      expect(course.video.posterSrc).toBeTruthy();

      const mp4DiskPath = path.join(
        PUBLIC_ROOT,
        course.video.embedUrl!.replace(/^\//, ""),
      );
      const posterDiskPath = path.join(
        PUBLIC_ROOT,
        course.video.posterSrc!.replace(/^\//, ""),
      );
      expect(fs.existsSync(mp4DiskPath)).toBe(true);
      expect(fs.statSync(mp4DiskPath).size).toBeGreaterThan(50_000);
      expect(fs.existsSync(posterDiskPath)).toBe(true);

      // Monotonic chapter timestamps
      for (let i = 1; i < course.video.chapters.length; i += 1) {
        expect(course.video.chapters[i].timestampSeconds).toBeGreaterThanOrEqual(
          course.video.chapters[i - 1].timestampSeconds,
        );
      }

      if (course.number !== 6) {
        expect(course.microLab).toBeDefined();
      }
      if (course.number === 9) {
        expect(course.microLab?.kind).toBe("ci-budget-sarif");
      }
      if (course.number === 11) {
        expect(course.slug).toBe("creative-direction");
        expect(course.video.embedUrl).toBe("/media/creative-direction-explainer.mp4");
        expect(course.video.posterSrc).toBe("/media/creative-direction/pair-1-after.jpg");
        expect(course.microLab?.kind).toBe("image-brief-lab");
      }
    }
  });
});
