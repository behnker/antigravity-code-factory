"use client";

import { type KeyboardEvent, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  FileCode2,
  FlaskConical,
  Gauge,
  GitFork,
  Layers,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Terminal,
  XCircle,
} from "lucide-react";
import {
  type A11yContrastDiagnosis,
  type A11yHidingPrediction,
  type A11yOracleLab,
  type A11yTriageVerdict,
  type BaselinePolicyConfig,
  type NativeTriageVerdict,
  estimateCiRunCostUsd,
  evaluateA11yOracleLab,
  evaluateCiBudgetSarifLab,
  evaluateContextBudget,
  evaluateGlassContrast,
  evaluateImageBriefLab,
  evaluateLoopAutonomy,
  evaluateNativeTriageLab,
  evaluateScenarioDrill,
  evaluateSwarmPartition,
  evaluateWebsiteFactoryLab,
} from "@/lib/micro-lab-engine";
import type {
  CiBudgetSarifLab,
  ContextBudgetLab,
  ImageBriefLab,
  LearningDepthMode,
  LoopAutonomyLab,
  MicroLab,
  NativeTriageLab,
  ScenarioDrillLab,
  SwarmPartitionLab,
  WebsiteFactoryLab,
} from "@/lib/schemas";

export interface InteractiveMicroLabProps {
  lab: MicroLab;
  learningDepthMode: LearningDepthMode;
  isCompleted: boolean;
  onMarkComplete: (labId: string) => void;
  className?: string;
}

function useEdgeTriggeredLabCompletion(
  passed: boolean,
  labId: string,
  onMarkComplete: (labId: string) => void,
) {
  const prevPassedRef = useRef(false);
  useEffect(() => {
    if (passed && !prevPassedRef.current) {
      onMarkComplete(labId);
    }
    prevPassedRef.current = passed;
  }, [passed, labId, onMarkComplete]);
}

function LabHeader({
  lab,
  learningDepthMode,
  isCompleted,
  passed,
  onReset,
}: {
  lab: MicroLab;
  learningDepthMode: LearningDepthMode;
  isCompleted: boolean;
  passed: boolean;
  onReset: () => void;
}) {
  const fallbackSubtitle = "instructions" in lab ? lab.instructions : "";
  const title =
    learningDepthMode === "eli5"
      ? (lab.eli5Title ?? lab.title)
      : lab.title;
  const subtitle =
    learningDepthMode === "eli5"
      ? (lab.eli5Subtitle ?? lab.subtitle ?? fallbackSubtitle)
      : (lab.subtitle ?? fallbackSubtitle);
  const badgeLabel = lab.badgeLabel ?? "Image Brief Lab";
  const estimatedMinutes = lab.estimatedMinutes ?? 6;

  return (
    <div className="mb-4 flex flex-wrap items-start justify-between gap-3 border-b border-glass-border pb-4">
      <div className="min-w-0 flex-1 space-y-1.5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-cyan-glow/45 bg-cyan-glow/12 px-2.5 py-0.5 font-mono text-xs font-semibold text-cyan-glow">
            <FlaskConical className="h-3.5 w-3.5" aria-hidden="true" />
            {badgeLabel}
          </span>
          <span className="glass-pill rounded-full px-2.5 py-0.5 font-mono text-xs text-ink-secondary">
            ~{estimatedMinutes} min hands-on
          </span>
          {(isCompleted || passed) && (
            <span
              data-testid="micro-lab-completed-badge"
              className="inline-flex items-center gap-1 rounded-full border border-emerald-glow/50 bg-emerald-glow/15 px-2.5 py-0.5 font-mono text-xs font-semibold text-emerald-glow"
            >
              <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
              Lab Passed
            </span>
          )}
        </div>
        <h3 className="text-base font-bold text-ink-primary sm:text-lg">
          {title}
        </h3>
        <p className="text-xs leading-relaxed text-ink-secondary sm:text-sm">
          {subtitle}
        </p>
      </div>

      <button
        type="button"
        onClick={onReset}
        className="glass-pill inline-flex shrink-0 items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium text-ink-secondary transition-colors hover:border-cyan-glow/60 hover:text-ink-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-glow"
      >
        <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
        Reset Lab
      </button>
    </div>
  );
}

function ScenarioDrillView({
  lab,
  learningDepthMode,
  isCompleted,
  onMarkComplete,
}: {
  lab: ScenarioDrillLab;
  learningDepthMode: LearningDepthMode;
  isCompleted: boolean;
  onMarkComplete: (labId: string) => void;
}) {
  const [selections, setSelections] = useState<Record<string, string>>({});
  const result = useMemo(
    () => evaluateScenarioDrill(lab, selections),
    [lab, selections],
  );

  useEdgeTriggeredLabCompletion(result.passed, lab.id, onMarkComplete);

  return (
    <div>
      <LabHeader
        lab={lab}
        learningDepthMode={learningDepthMode}
        isCompleted={isCompleted}
        passed={result.passed}
        onReset={() => setSelections({})}
      />

      <div className="space-y-4">
        {lab.scenarios.map((scenario, idx) => {
          const chosenId = selections[scenario.id];
          const chosenOption = scenario.options.find(
            (opt) => opt.id === chosenId,
          );
          const promptText =
            learningDepthMode === "eli5"
              ? scenario.eli5Prompt
              : scenario.prompt;

          return (
            <div
              key={scenario.id}
              className="rounded-xl border border-glass-border bg-void-950/70 p-4"
            >
              <p className="text-xs font-semibold text-ink-primary sm:text-sm">
                <span className="mr-2 font-mono text-cyan-glow">
                  Q{idx + 1}.
                </span>
                {promptText}
              </p>

              <div
                role="group"
                aria-label={`Scenario ${idx + 1} choices`}
                className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2"
              >
                {scenario.options.map((option) => {
                  const isSelected = chosenId === option.id;
                  const stateClasses = isSelected
                    ? option.isCorrect
                      ? "border-emerald-glow/70 bg-emerald-glow/15 text-ink-primary"
                      : "border-rose-glow/70 bg-rose-glow/15 text-ink-primary"
                    : "border-glass-border bg-void-900/70 text-ink-secondary hover:border-cyan-glow/55 hover:text-ink-primary";

                  return (
                    <button
                      key={option.id}
                      type="button"
                      aria-pressed={isSelected}
                      onClick={() =>
                        setSelections((prev) => ({
                          ...prev,
                          [scenario.id]: option.id,
                        }))
                      }
                      className={`rounded-xl border px-3 py-2.5 text-left text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-glow ${stateClasses}`}
                    >
                      {option.label}
                    </button>
                  );
                })}
              </div>

              {chosenOption && (
                <div
                  aria-live="polite"
                  className={`mt-3 rounded-lg border px-3 py-2 text-xs leading-relaxed ${
                    chosenOption.isCorrect
                      ? "border-emerald-glow/40 bg-emerald-glow/10 text-ink-primary"
                      : "border-amber-glow/40 bg-amber-glow/10 text-ink-primary"
                  }`}
                >
                  <span className="mr-1.5 font-mono font-bold">
                    {chosenOption.isCorrect ? "PASS:" : "TRY AGAIN:"}
                  </span>
                  {learningDepthMode === "eli5"
                    ? chosenOption.eli5Feedback
                    : chosenOption.feedback}
                </div>
              )}
            </div>
          );
        })}
      </div>

      <div
        aria-live="polite"
        className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-glass-border bg-void-900/70 px-4 py-2.5 text-xs"
      >
        <span className="font-mono text-ink-secondary">
          Score:{" "}
          <strong className="text-ink-primary">
            {result.correctCount} / {result.totalCount}
          </strong>{" "}
          correct
        </span>
        <span
          className={`font-mono font-semibold ${
            result.passed ? "text-emerald-glow" : "text-cyan-glow"
          }`}
        >
          {result.passed
            ? "All scenarios mastered · Progress saved locally"
            : `Select the best answer for all ${result.totalCount} scenarios`}
        </span>
      </div>
    </div>
  );
}

function ContextBudgetView({
  lab,
  learningDepthMode,
  isCompleted,
  onMarkComplete,
}: {
  lab: ContextBudgetLab;
  learningDepthMode: LearningDepthMode;
  isCompleted: boolean;
  onMarkComplete: (labId: string) => void;
}) {
  const buildDefaults = () =>
    Object.fromEntries(
      lab.modules.map((m) => [
        m.id,
        m.defaultAlwaysOn ? "always-on" : "progressive-skill",
      ]),
    ) as Record<string, "always-on" | "progressive-skill">;

  const [placements, setPlacements] = useState<
    Record<string, "always-on" | "progressive-skill">
  >(buildDefaults);

  const evalResult = useMemo(
    () => evaluateContextBudget(lab, placements),
    [lab, placements],
  );

  useEdgeTriggeredLabCompletion(evalResult.passed, lab.id, onMarkComplete);

  const barWidth = Math.min(100, evalResult.utilizationPercent);

  return (
    <div>
      <LabHeader
        lab={lab}
        learningDepthMode={learningDepthMode}
        isCompleted={isCompleted}
        passed={evalResult.passed}
        onReset={() => setPlacements(buildDefaults())}
      />

      <div className="mb-4 rounded-xl border border-glass-border bg-void-950/80 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="inline-flex items-center gap-1.5 font-semibold text-ink-primary">
            <Gauge className="h-4 w-4 text-cyan-glow" aria-hidden="true" />
            Always-On AGENTS.md Footprint
          </span>
          <span
            data-testid="context-budget-meter"
            className={`font-mono font-bold ${
              evalResult.withinBudget ? "text-emerald-glow" : "text-rose-glow"
            }`}
          >
            {evalResult.alwaysOnBytes.toLocaleString()} B /{" "}
            {evalResult.budgetBytes.toLocaleString()} B (
            {evalResult.utilizationPercent}%)
          </span>
        </div>
        <div className="mt-2 h-2.5 w-full overflow-hidden rounded-full bg-void-800">
          <div
            className={`h-full rounded-full transition-all ${
              evalResult.withinBudget ? "bg-emerald-glow" : "bg-rose-glow"
            }`}
            style={{ width: `${barWidth}%` }}
          />
        </div>
        <p aria-live="polite" className="mt-2 text-xs text-ink-secondary">
          {evalResult.passed
            ? "Optimal! Core security guardrails stay Always-On while heavy runbooks load on demand as progressive skills."
            : evalResult.missingCriticalIds.length > 0
              ? "Warning: Keep critical security & secret guardrails Always-On so every turn enforces them."
              : !evalResult.withinBudget
                ? "Over the 10 KB context budget! Move heavy step-by-step runbooks to Progressive Skills."
                : "Almost there — check each item's recommended placement for clean progressive disclosure."}
        </p>
      </div>

      <div className="space-y-2.5">
        {lab.modules.map((mod) => {
          const current = placements[mod.id] ?? "always-on";
          return (
            <div
              key={mod.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-glass-border bg-void-950/60 p-3"
            >
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-semibold text-ink-primary">
                    {mod.label}
                  </span>
                  <span className="font-mono text-xs text-cyan-glow">
                    {(mod.bytes / 1024).toFixed(1)} KB
                  </span>
                  {mod.criticalSecurity && (
                    <span className="rounded-full border border-amber-glow/40 bg-amber-glow/10 px-2 py-0.5 font-mono text-xs text-amber-glow">
                      Security Core
                    </span>
                  )}
                </div>
                <p className="mt-1 text-xs text-ink-muted">{mod.rationale}</p>
              </div>

              <div
                role="group"
                aria-label={`Placement for ${mod.label}`}
                className="flex shrink-0 items-center gap-1.5"
              >
                <button
                  type="button"
                  aria-pressed={current === "always-on"}
                  onClick={() =>
                    setPlacements((prev) => ({
                      ...prev,
                      [mod.id]: "always-on",
                    }))
                  }
                  className={`rounded-lg border px-2.5 py-1.5 font-mono text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-glow ${
                    current === "always-on"
                      ? "border-cyan-glow/70 bg-cyan-glow/15 text-ink-primary"
                      : "border-glass-border bg-void-900 text-ink-secondary hover:text-ink-primary"
                  }`}
                >
                  Always-On
                </button>
                <button
                  type="button"
                  aria-pressed={current === "progressive-skill"}
                  onClick={() =>
                    setPlacements((prev) => ({
                      ...prev,
                      [mod.id]: "progressive-skill",
                    }))
                  }
                  className={`rounded-lg border px-2.5 py-1.5 font-mono text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-glow ${
                    current === "progressive-skill"
                      ? "border-emerald-glow/70 bg-emerald-glow/15 text-ink-primary"
                      : "border-glass-border bg-void-900 text-ink-secondary hover:text-ink-primary"
                  }`}
                >
                  Skill (On-Demand)
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function LoopAutonomyView({
  lab,
  learningDepthMode,
  isCompleted,
  onMarkComplete,
}: {
  lab: LoopAutonomyLab;
  learningDepthMode: LearningDepthMode;
  isCompleted: boolean;
  onMarkComplete: (labId: string) => void;
}) {
  const buildDefaults = () =>
    Object.fromEntries(
      lab.tasks.map((t) => [t.id, t.defaultMode]),
    ) as Record<string, "lights-out" | "human-lit">;

  const [taskModes, setTaskModes] = useState<
    Record<string, "lights-out" | "human-lit">
  >(buildDefaults);
  const [loopCount, setLoopCount] = useState<number>(lab.initialLoops);
  const [decoupledVerifier, setDecoupledVerifier] = useState<boolean>(false);

  const evalResult = useMemo(
    () => evaluateLoopAutonomy(lab, taskModes, loopCount, decoupledVerifier),
    [lab, taskModes, loopCount, decoupledVerifier],
  );

  useEdgeTriggeredLabCompletion(evalResult.passed, lab.id, onMarkComplete);

  const handleReset = () => {
    setTaskModes(buildDefaults());
    setLoopCount(lab.initialLoops);
    setDecoupledVerifier(false);
  };

  return (
    <div>
      <LabHeader
        lab={lab}
        learningDepthMode={learningDepthMode}
        isCompleted={isCompleted}
        passed={evalResult.passed}
        onReset={handleReset}
      />

      <div className="mb-4 grid grid-cols-1 gap-3 md:grid-cols-2">
        <div className="rounded-xl border border-glass-border bg-void-950/75 p-4">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor={`${lab.id}-loop-slider`}
              className="text-xs font-semibold text-ink-primary"
            >
              Active Concurrent Loops
            </label>
            <span
              className={`font-mono text-xs font-bold ${
                evalResult.withinLoopCap ? "text-emerald-glow" : "text-rose-glow"
              }`}
            >
              {loopCount} loops (Target {lab.minLoops}–{lab.maxLoops})
            </span>
          </div>
          <input
            id={`${lab.id}-loop-slider`}
            type="range"
            min={1}
            max={8}
            value={loopCount}
            onChange={(e) => setLoopCount(Number(e.target.value))}
            className="mt-3 w-full accent-cyan-glow"
          />
          <p className="mt-1.5 text-xs text-ink-muted">
            Capping concurrent loops at {lab.minLoops}–{lab.maxLoops} protects
            human outer-loop review bandwidth.
          </p>
        </div>

        <div className="flex flex-col justify-between rounded-xl border border-glass-border bg-void-950/75 p-4">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-ink-primary">
              Decoupled Verifier Context
            </span>
            <button
              type="button"
              aria-pressed={decoupledVerifier}
              onClick={() => setDecoupledVerifier((prev) => !prev)}
              className={`rounded-lg border px-3 py-1 font-mono text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-glow ${
                decoupledVerifier
                  ? "border-emerald-glow/70 bg-emerald-glow/15 text-emerald-glow"
                  : "border-rose-glow/60 bg-rose-glow/15 text-rose-glow"
              }`}
            >
              {decoupledVerifier ? "Enabled (cf-reviewer)" : "Self-Graded (Risk)"}
            </button>
          </div>
          <p className="mt-2 text-xs text-ink-muted">
            Never let the generator grade its own homework — isolate verification
            in a clean reviewer context.
          </p>
        </div>
      </div>

      <div className="space-y-2.5">
        {lab.tasks.map((task) => {
          const mode = taskModes[task.id] ?? task.defaultMode;
          return (
            <div
              key={task.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-glass-border bg-void-950/60 p-3"
            >
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-semibold text-ink-primary">
                    {task.label}
                  </span>
                  <span
                    className={`rounded-full border px-2 py-0.5 font-mono text-xs ${
                      task.blastRadius === "high"
                        ? "border-rose-glow/40 bg-rose-glow/10 text-rose-glow"
                        : "border-emerald-glow/40 bg-emerald-glow/10 text-emerald-glow"
                    }`}
                  >
                    {task.blastRadius === "high"
                      ? "High Blast Radius"
                      : "Low Blast Radius"}
                  </span>
                </div>
                <p className="mt-1 text-xs text-ink-muted">{task.rationale}</p>
              </div>

              <div
                role="group"
                aria-label={`Autonomy mode for ${task.label}`}
                className="flex shrink-0 items-center gap-1.5"
              >
                <button
                  type="button"
                  aria-pressed={mode === "lights-out"}
                  onClick={() =>
                    setTaskModes((prev) => ({
                      ...prev,
                      [task.id]: "lights-out",
                    }))
                  }
                  className={`rounded-lg border px-2.5 py-1.5 font-mono text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-glow ${
                    mode === "lights-out"
                      ? "border-cyan-glow/70 bg-cyan-glow/15 text-ink-primary"
                      : "border-glass-border bg-void-900 text-ink-secondary hover:text-ink-primary"
                  }`}
                >
                  Lights-Out
                </button>
                <button
                  type="button"
                  aria-pressed={mode === "human-lit"}
                  onClick={() =>
                    setTaskModes((prev) => ({
                      ...prev,
                      [task.id]: "human-lit",
                    }))
                  }
                  className={`rounded-lg border px-2.5 py-1.5 font-mono text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-glow ${
                    mode === "human-lit"
                      ? "border-amber-glow/70 bg-amber-glow/15 text-ink-primary"
                      : "border-glass-border bg-void-900 text-ink-secondary hover:text-ink-primary"
                  }`}
                >
                  Human-Lit
                </button>
              </div>
            </div>
          );
        })}
      </div>

      <div
        aria-live="polite"
        data-testid="loop-autonomy-verdict"
        className={`mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border px-4 py-3 text-xs ${
          evalResult.verdict === "lit-factory"
            ? "border-emerald-glow/50 bg-emerald-glow/10 text-ink-primary"
            : evalResult.verdict === "dark-factory-risk"
              ? "border-rose-glow/50 bg-rose-glow/10 text-ink-primary"
              : "border-amber-glow/50 bg-amber-glow/10 text-ink-primary"
        }`}
      >
        <span className="inline-flex items-center gap-2 font-mono font-bold">
          {evalResult.verdict === "lit-factory" ? (
            <ShieldCheck className="h-4 w-4 text-emerald-glow" aria-hidden="true" />
          ) : (
            <AlertTriangle className="h-4 w-4 text-rose-glow" aria-hidden="true" />
          )}
          Factory Verdict:{" "}
          {evalResult.verdict === "lit-factory"
            ? "LIT SOFTWARE FACTORY (SHIP-READY)"
            : evalResult.verdict === "dark-factory-risk"
              ? "DARK FACTORY RISK — ADD HUMAN GUARDRAILS"
              : "NEEDS GUARDRAILS"}
        </span>
        <span className="font-mono text-ink-secondary">
          Tasks: {evalResult.correctTasks}/{evalResult.totalTasks} · Loops:{" "}
          {loopCount}
        </span>
      </div>
    </div>
  );
}

function SwarmPartitionView({
  lab,
  learningDepthMode,
  isCompleted,
  onMarkComplete,
}: {
  lab: SwarmPartitionLab;
  learningDepthMode: LearningDepthMode;
  isCompleted: boolean;
  onMarkComplete: (labId: string) => void;
}) {
  const buildDefaults = () =>
    Object.fromEntries(
      lab.files.map((f) => [f.id, [...f.initialWorkers]]),
    ) as Record<string, string[]>;

  const [assignments, setAssignments] =
    useState<Record<string, string[]>>(buildDefaults);

  const evalResult = useMemo(
    () => evaluateSwarmPartition(lab, assignments),
    [lab, assignments],
  );

  useEdgeTriggeredLabCompletion(evalResult.passed, lab.id, onMarkComplete);

  const toggleWorker = (fileId: string, worker: string) => {
    setAssignments((prev) => {
      const current = prev[fileId] ?? [];
      const exists = current.includes(worker);
      const next = exists
        ? current.filter((w) => w !== worker)
        : [...current, worker];
      return { ...prev, [fileId]: next };
    });
  };

  return (
    <div>
      <LabHeader
        lab={lab}
        learningDepthMode={learningDepthMode}
        isCompleted={isCompleted}
        passed={evalResult.passed}
        onReset={() => setAssignments(buildDefaults())}
      />

      <div className="space-y-2.5">
        {lab.files.map((file) => {
          const assigned = assignments[file.id] ?? [];
          const hasCollision = assigned.length > 1;
          return (
            <div
              key={file.id}
              className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border p-3 ${
                hasCollision
                  ? "border-rose-glow/60 bg-rose-glow/10"
                  : "border-glass-border bg-void-950/65"
              }`}
            >
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <code className="font-mono text-xs font-semibold text-cyan-glow">
                    {file.path}
                  </code>
                  {hasCollision && (
                    <span className="rounded-full border border-rose-glow/50 bg-rose-glow/20 px-2 py-0.5 font-mono text-xs font-semibold text-rose-glow">
                      Write Collision!
                    </span>
                  )}
                </div>
                <p className="mt-0.5 text-xs text-ink-muted">{file.role}</p>
              </div>

              <div
                role="group"
                aria-label={`Assign worker for ${file.path}`}
                className="flex shrink-0 flex-wrap items-center gap-1.5"
              >
                {lab.workers.map((worker) => {
                  const active = assigned.includes(worker);
                  return (
                    <button
                      key={worker}
                      type="button"
                      aria-pressed={active}
                      onClick={() => toggleWorker(file.id, worker)}
                      className={`rounded-lg border px-2.5 py-1.5 font-mono text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-glow ${
                        active
                          ? "border-cyan-glow/75 bg-cyan-glow/15 text-ink-primary"
                          : "border-glass-border bg-void-900 text-ink-secondary hover:text-ink-primary"
                      }`}
                    >
                      {worker}
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>

      <div
        aria-live="polite"
        data-testid="swarm-partition-verdict"
        className={`mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border px-4 py-3 text-xs ${
          evalResult.passed
            ? "border-emerald-glow/50 bg-emerald-glow/10 text-ink-primary"
            : "border-amber-glow/50 bg-amber-glow/10 text-ink-primary"
        }`}
      >
        <span className="inline-flex items-center gap-2 font-mono font-bold">
          <GitFork className="h-4 w-4 text-cyan-glow" aria-hidden="true" />
          {evalResult.passed
            ? "ZERO COLLISIONS · SAFE TO LAUNCH /SWARM"
            : evalResult.collisionPaths.length > 0
              ? `${evalResult.collisionPaths.length} file write collision(s) detected — assign exactly 1 owner per file`
              : evalResult.verifierWritePaths.length > 0
                ? "Keep @verifier read-only on production files (assign @verifier only to tests/QA)"
                : "Assign each file exclusively to its domain owner (@backend, @frontend, or @verifier)"}
        </span>
      </div>
    </div>
  );
}

function WebsiteFactoryLabView({
  lab,
  learningDepthMode,
  isCompleted,
  onMarkComplete,
}: {
  lab: WebsiteFactoryLab;
  learningDepthMode: LearningDepthMode;
  isCompleted: boolean;
  onMarkComplete: (labId: string) => void;
}) {
  const defaultOpts = () =>
    lab.glbOptimizations
      .filter((o) => o.defaultEnabled)
      .map((o) => o.id);
  const defaultGeos = () =>
    lab.geoChecks.filter((g) => g.defaultEnabled).map((g) => g.id);

  const [presetId, setPresetId] = useState<string>(lab.defaultPresetId);
  const [enabledOpts, setEnabledOpts] = useState<string[]>(defaultOpts);
  const [enabledGeos, setEnabledGeos] = useState<string[]>(defaultGeos);

  const evalResult = useMemo(
    () => evaluateWebsiteFactoryLab(lab, presetId, enabledOpts, enabledGeos),
    [lab, presetId, enabledOpts, enabledGeos],
  );

  useEdgeTriggeredLabCompletion(evalResult.passed, lab.id, onMarkComplete);

  const activePreset =
    lab.contrastPresets.find((p) => p.id === presetId) ??
    lab.contrastPresets[0];

  const handleReset = () => {
    setPresetId(lab.defaultPresetId);
    setEnabledOpts(defaultOpts());
    setEnabledGeos(defaultGeos());
  };

  return (
    <div>
      <LabHeader
        lab={lab}
        learningDepthMode={learningDepthMode}
        isCompleted={isCompleted}
        passed={evalResult.passed}
        onReset={handleReset}
      />

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {/* Gate A: Live WCAG 2.1 AA/AAA Contrast Matrix */}
        <div className="rounded-xl border border-glass-border bg-void-950/75 p-4">
          <div className="mb-2 flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 font-mono text-xs font-semibold text-cyan-glow">
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              Gate A · WCAG Contrast
            </span>
            <span
              data-testid="wcag-ratio-badge"
              className={`rounded-full border px-2 py-0.5 font-mono text-xs font-bold ${
                evalResult.contrastPass
                  ? "border-emerald-glow/50 bg-emerald-glow/15 text-emerald-glow"
                  : "border-rose-glow/50 bg-rose-glow/15 text-rose-glow"
              }`}
            >
              {evalResult.contrastRatio}:1 · {evalResult.wcagGrade}
            </span>
          </div>

          <div
            role="group"
            aria-label="WCAG semantic token contrast presets"
            className="space-y-1.5"
          >
            {lab.contrastPresets.map((preset) => (
              <button
                key={preset.id}
                type="button"
                aria-pressed={preset.id === presetId}
                onClick={() => setPresetId(preset.id)}
                className={`w-full rounded-lg border px-2.5 py-2 text-left text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-glow ${
                  preset.id === presetId
                    ? "border-cyan-glow/70 bg-cyan-glow/15 text-ink-primary"
                    : "border-glass-border bg-void-900/70 text-ink-secondary hover:text-ink-primary"
                }`}
              >
                <div className="font-semibold">{preset.label}</div>
                <div className="font-mono text-xs text-ink-muted">
                  {preset.fgLabel} on {preset.bgLabel}
                </div>
              </button>
            ))}
          </div>

          {activePreset && (
            <div
              className="mt-3 rounded-lg border border-glass-border p-3 text-xs font-semibold"
              style={{
                backgroundColor: activePreset.bgHex,
                color: activePreset.fgHex,
              }}
            >
              <div>Aa · Live Token Preview ({activePreset.mode})</div>
              <p className="mt-1 font-normal">{activePreset.note}</p>
            </div>
          )}
        </div>

        {/* Gate B: GLB Compression Pipeline Estimator */}
        <div className="rounded-xl border border-glass-border bg-void-950/75 p-4">
          <div className="mb-2 flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 font-mono text-xs font-semibold text-violet-glow">
              <Layers className="h-3.5 w-3.5" aria-hidden="true" />
              Gate B · GLB Budget
            </span>
            <span
              data-testid="glb-budget-badge"
              className={`rounded-full border px-2 py-0.5 font-mono text-xs font-bold ${
                evalResult.glbPass
                  ? "border-emerald-glow/50 bg-emerald-glow/15 text-emerald-glow"
                  : "border-rose-glow/50 bg-rose-glow/15 text-rose-glow"
              }`}
            >
              {evalResult.estimatedGlbKb.toLocaleString()} KB (-
              {evalResult.reductionPercent}%)
            </span>
          </div>
          <p className="mb-2.5 text-xs text-ink-muted">
            Raw model: {(lab.rawGlbKb / 1024).toFixed(2)} MB · Target:{" "}
            {"<="} {(lab.glbTargetKb / 1024).toFixed(1)} MB
          </p>
          <div className="space-y-2">
            {lab.glbOptimizations.map((opt) => {
              const checked = enabledOpts.includes(opt.id);
              return (
                <button
                  key={opt.id}
                  type="button"
                  aria-pressed={checked}
                  onClick={() =>
                    setEnabledOpts((prev) =>
                      checked
                        ? prev.filter((id) => id !== opt.id)
                        : [...prev, opt.id],
                    )
                  }
                  className={`w-full rounded-lg border px-3 py-2 text-left text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-glow ${
                    checked
                      ? "border-emerald-glow/60 bg-emerald-glow/12 text-ink-primary"
                      : "border-glass-border bg-void-900/70 text-ink-secondary hover:text-ink-primary"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 font-semibold">
                    <span>{opt.label}</span>
                    <span className="font-mono text-xs">
                      {checked ? "ON" : "OFF"}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-ink-muted">
                    {opt.explanation}
                  </p>
                </button>
              );
            })}
          </div>
        </div>

        {/* Gate C: Tri-Layer GEO / AEO Search Readiness */}
        <div className="rounded-xl border border-glass-border bg-void-950/75 p-4">
          <div className="mb-2 flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 font-mono text-xs font-semibold text-emerald-glow">
              <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
              Gate C · GEO / AEO
            </span>
            <span
              data-testid="geo-readiness-badge"
              className={`rounded-full border px-2 py-0.5 font-mono text-xs font-bold ${
                evalResult.geoPass
                  ? "border-emerald-glow/50 bg-emerald-glow/15 text-emerald-glow"
                  : "border-amber-glow/50 bg-amber-glow/15 text-amber-glow"
              }`}
            >
              {evalResult.geoPassedCount}/{evalResult.geoTotalCount} Ready
            </span>
          </div>
          <div className="space-y-2">
            {lab.geoChecks.map((check) => {
              const checked = enabledGeos.includes(check.id);
              return (
                <button
                  key={check.id}
                  type="button"
                  aria-pressed={checked}
                  onClick={() =>
                    setEnabledGeos((prev) =>
                      checked
                        ? prev.filter((id) => id !== check.id)
                        : [...prev, check.id],
                    )
                  }
                  className={`w-full rounded-lg border px-3 py-2 text-left text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-glow ${
                    checked
                      ? "border-emerald-glow/60 bg-emerald-glow/12 text-ink-primary"
                      : "border-glass-border bg-void-900/70 text-ink-secondary hover:text-ink-primary"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 font-semibold">
                    <span>{check.label}</span>
                    <span className="font-mono text-xs">
                      {checked ? "PASS" : "MISSING"}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-ink-muted">
                    {check.explanation}
                  </p>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      <div
        aria-live="polite"
        data-testid="website-factory-lab-verdict"
        className={`mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border px-4 py-3 text-xs ${
          evalResult.passed
            ? "border-emerald-glow/50 bg-emerald-glow/10 text-ink-primary"
            : "border-amber-glow/50 bg-amber-glow/10 text-ink-primary"
        }`}
      >
        <span className="font-mono font-bold">
          {evalResult.passed
            ? "ALL 3 WEBSITE FACTORY GATES CLEARED (SHIP-READY)"
            : "Clear Gate A (>= 4.5:1 WCAG), Gate B (<= 2.0 MB GLB), and Gate C (3/3 GEO) to pass"}
        </span>
      </div>
    </div>
  );
}

function CiBudgetSarifLabView({
  lab,
  learningDepthMode,
  isCompleted,
  onMarkComplete,
}: {
  lab: CiBudgetSarifLab;
  learningDepthMode: LearningDepthMode;
  isCompleted: boolean;
  onMarkComplete: (labId: string) => void;
}) {
  const [scenarioId, setScenarioId] = useState<string>(lab.defaultScenarioId);
  const [maxTurns, setMaxTurns] = useState<number>(lab.defaultMaxTurns);
  const [maxSeconds, setMaxSeconds] = useState<number>(lab.defaultMaxSeconds);
  const [maxBudgetUsd, setMaxBudgetUsd] = useState<number>(
    lab.defaultMaxBudgetUsd,
  );
  const [sandboxEnabled, setSandboxEnabled] = useState<boolean>(true);
  const [dangerouslySkipPermissions, setDangerouslySkipPermissions] =
    useState<boolean>(false);
  const [activeReportTab, setActiveReportTab] = useState<"sarif" | "junit">(
    "sarif",
  );

  const evalResult = useMemo(
    () =>
      evaluateCiBudgetSarifLab(lab, {
        scenarioId,
        maxTurns,
        maxSeconds,
        maxBudgetUsd,
        sandboxEnabled,
        dangerouslySkipPermissions,
      }),
    [
      lab,
      scenarioId,
      maxTurns,
      maxSeconds,
      maxBudgetUsd,
      sandboxEnabled,
      dangerouslySkipPermissions,
    ],
  );

  useEdgeTriggeredLabCompletion(evalResult.passed, lab.id, onMarkComplete);

  const handleReset = () => {
    setScenarioId(lab.defaultScenarioId);
    setMaxTurns(lab.defaultMaxTurns);
    setMaxSeconds(lab.defaultMaxSeconds);
    setMaxBudgetUsd(lab.defaultMaxBudgetUsd);
    setSandboxEnabled(true);
    setDangerouslySkipPermissions(false);
    setActiveReportTab("sarif");
  };

  const breakerToneClass =
    evalResult.breakerStatus === "PASS"
      ? evalResult.scenario.expectedVerdict === "SHIP"
        ? "border-emerald-glow/50 bg-emerald-glow/15 text-emerald-glow"
        : "border-amber-glow/50 bg-amber-glow/15 text-amber-glow"
      : "border-rose-glow/50 bg-rose-glow/15 text-rose-glow";

  return (
    <div data-testid="ci-budget-sarif-lab">
      <LabHeader
        lab={lab}
        learningDepthMode={learningDepthMode}
        isCompleted={isCompleted}
        passed={evalResult.passed}
        onReset={handleReset}
      />

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Column 1: Stream Trace Scenarios & Safety Flags */}
        <div className="space-y-4 lg:col-span-5">
          <div className="rounded-xl border border-glass-border bg-void-950/75 p-4">
            <div className="mb-2.5 flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 font-mono text-xs font-semibold text-cyan-glow">
                <Terminal className="h-3.5 w-3.5" aria-hidden="true" />
                Stream-JSON Trace Replay
              </span>
              <span className="font-mono text-xs text-ink-muted">
                agy -p --output-format stream-json
              </span>
            </div>

            <div
              role="group"
              aria-label="Simulated CI stream-json scenarios"
              className="space-y-2"
            >
              {lab.scenarios.map((scenario) => {
                const active = scenario.id === evalResult.scenario.id;
                const estUsd = estimateCiRunCostUsd(scenario);
                return (
                  <button
                    key={scenario.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setScenarioId(scenario.id)}
                    className={`w-full rounded-xl border px-3 py-2.5 text-left text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-glow ${
                      active
                        ? "border-cyan-glow/75 bg-cyan-glow/15 text-ink-primary"
                        : "border-glass-border bg-void-900/70 text-ink-secondary hover:border-cyan-glow/45 hover:text-ink-primary"
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 font-semibold">
                      <span>
                        {learningDepthMode === "eli5"
                          ? scenario.eli5Label
                          : scenario.label}
                      </span>
                      <span className="font-mono text-xs text-cyan-glow">
                        ${estUsd.toFixed(2)}
                      </span>
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-2 font-mono text-xs text-ink-muted">
                      <span>{scenario.model}</span>
                      <span>·</span>
                      <span>{scenario.simulatedTurns} turns</span>
                      <span>·</span>
                      <span>{scenario.simulatedSeconds}s</span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="rounded-xl border border-glass-border bg-void-950/75 p-4">
            <span className="inline-flex items-center gap-1.5 font-mono text-xs font-semibold text-emerald-glow">
              <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
              Mandatory Sandbox Guardrails
            </span>
            <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
              <button
                type="button"
                aria-pressed={sandboxEnabled}
                onClick={() => setSandboxEnabled((prev) => !prev)}
                className={`rounded-xl border px-3 py-2 text-left font-mono text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-glow ${
                  sandboxEnabled
                    ? "border-emerald-glow/65 bg-emerald-glow/15 text-emerald-glow"
                    : "border-rose-glow/65 bg-rose-glow/15 text-rose-glow"
                }`}
              >
                --sandbox: {sandboxEnabled ? "ON" : "OFF"}
              </button>
              <button
                type="button"
                aria-pressed={dangerouslySkipPermissions}
                onClick={() => setDangerouslySkipPermissions((prev) => !prev)}
                className={`rounded-xl border px-3 py-2 text-left font-mono text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-glow ${
                  dangerouslySkipPermissions
                    ? "border-rose-glow/65 bg-rose-glow/15 text-rose-glow"
                    : "border-emerald-glow/65 bg-emerald-glow/15 text-emerald-glow"
                }`}
              >
                skip-perms: {dangerouslySkipPermissions ? "DANGER" : "OFF"}
              </button>
            </div>
            <p className="mt-2 text-xs text-ink-muted">
              Headless CI must always pass --sandbox and never enable
              --dangerously-skip-permissions.
            </p>
          </div>
        </div>

        {/* Column 2: Circuit Breaker Caps + Live SARIF 2.1.0 & JUnit XML Output */}
        <div className="space-y-4 lg:col-span-7">
          <div className="rounded-xl border border-glass-border bg-void-950/75 p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 font-mono text-xs font-semibold text-violet-glow">
                <Gauge className="h-3.5 w-3.5" aria-hidden="true" />
                Client-Side Circuit Breaker Caps
              </span>
              <span
                data-testid="ci-breaker-status-badge"
                className={`rounded-full border px-2.5 py-0.5 font-mono text-xs font-bold ${breakerToneClass}`}
              >
                {evalResult.breakerStatus} · EXIT {evalResult.exitCode}
              </span>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div>
                <div className="flex items-center justify-between gap-1 text-xs">
                  <label
                    htmlFor={`${lab.id}-max-turns`}
                    className="font-semibold text-ink-primary"
                  >
                    --max-turns
                  </label>
                  <span className="font-mono text-cyan-glow">
                    {maxTurns} ({"<="} {lab.targetMaxTurns})
                  </span>
                </div>
                <input
                  id={`${lab.id}-max-turns`}
                  type="range"
                  min={4}
                  max={25}
                  step={1}
                  value={maxTurns}
                  onChange={(e) => setMaxTurns(Number(e.target.value))}
                  className="mt-2 w-full accent-cyan-glow focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-glow"
                />
              </div>

              <div>
                <div className="flex items-center justify-between gap-1 text-xs">
                  <label
                    htmlFor={`${lab.id}-max-seconds`}
                    className="font-semibold text-ink-primary"
                  >
                    --max-seconds
                  </label>
                  <span className="font-mono text-cyan-glow">
                    {maxSeconds}s
                  </span>
                </div>
                <input
                  id={`${lab.id}-max-seconds`}
                  type="range"
                  min={60}
                  max={600}
                  step={30}
                  value={maxSeconds}
                  onChange={(e) => setMaxSeconds(Number(e.target.value))}
                  className="mt-2 w-full accent-cyan-glow focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-glow"
                />
              </div>

              <div>
                <div className="flex items-center justify-between gap-1 text-xs">
                  <label
                    htmlFor={`${lab.id}-max-budget`}
                    className="font-semibold text-ink-primary"
                  >
                    --max-budget-usd
                  </label>
                  <span className="font-mono text-cyan-glow">
                    ${maxBudgetUsd.toFixed(2)} ({"<="} $
                    {lab.targetMaxBudgetUsd.toFixed(2)})
                  </span>
                </div>
                <input
                  id={`${lab.id}-max-budget`}
                  type="range"
                  min={0.25}
                  max={5}
                  step={0.25}
                  value={maxBudgetUsd}
                  onChange={(e) => setMaxBudgetUsd(Number(e.target.value))}
                  className="mt-2 w-full accent-cyan-glow focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-glow"
                />
              </div>
            </div>

            <div className="mt-3 grid grid-cols-3 gap-2 rounded-lg border border-glass-border bg-void-900/75 p-2.5 text-center font-mono text-xs">
              <div>
                <div className="text-ink-muted">Turns Used</div>
                <div className="font-bold text-ink-primary">
                  {evalResult.turnsUsed} / {maxTurns}
                </div>
              </div>
              <div>
                <div className="text-ink-muted">Wall Clock</div>
                <div className="font-bold text-ink-primary">
                  {evalResult.secondsUsed}s / {maxSeconds}s
                </div>
              </div>
              <div>
                <div className="text-ink-muted">Est. Spend</div>
                <div className="font-bold text-ink-primary">
                  ${evalResult.estimatedUsd.toFixed(4)} / $
                  {maxBudgetUsd.toFixed(2)}
                </div>
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-glass-border bg-void-950/75 p-4">
            <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 font-mono text-xs font-semibold text-cyan-glow">
                <FileCode2 className="h-3.5 w-3.5" aria-hidden="true" />
                Generated CI Gate Report Preview
              </span>
              <div
                role="group"
                aria-label="CI report output format"
                className="flex items-center gap-1.5"
              >
                <button
                  type="button"
                  aria-pressed={activeReportTab === "sarif"}
                  onClick={() => setActiveReportTab("sarif")}
                  className={`rounded-lg border px-2.5 py-1 font-mono text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-glow ${
                    activeReportTab === "sarif"
                      ? "border-cyan-glow/75 bg-cyan-glow/15 text-ink-primary"
                      : "border-glass-border bg-void-900 text-ink-secondary hover:text-ink-primary"
                  }`}
                >
                  SARIF 2.1.0
                </button>
                <button
                  type="button"
                  aria-pressed={activeReportTab === "junit"}
                  onClick={() => setActiveReportTab("junit")}
                  className={`rounded-lg border px-2.5 py-1 font-mono text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-glow ${
                    activeReportTab === "junit"
                      ? "border-violet-glow/75 bg-violet-glow/15 text-ink-primary"
                      : "border-glass-border bg-void-900 text-ink-secondary hover:text-ink-primary"
                  }`}
                >
                  JUnit XML
                </button>
              </div>
            </div>

            <pre
              data-testid="ci-report-preview"
              className="max-h-48 overflow-auto rounded-lg border border-glass-border bg-void-950 p-3 font-mono text-xs leading-relaxed text-ink-secondary"
            >
              <code>
                {activeReportTab === "sarif"
                  ? evalResult.sarifPreview
                  : evalResult.junitSummary}
              </code>
            </pre>
          </div>
        </div>
      </div>

      <div
        aria-live="polite"
        data-testid="ci-budget-sarif-verdict"
        className={`mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border px-4 py-3 text-xs ${
          evalResult.passed
            ? "border-emerald-glow/50 bg-emerald-glow/10 text-ink-primary"
            : "border-amber-glow/50 bg-amber-glow/10 text-ink-primary"
        }`}
      >
        <span className="inline-flex items-center gap-2 font-mono font-bold">
          {evalResult.passed ? (
            <ShieldCheck
              className="h-4 w-4 text-emerald-glow"
              aria-hidden="true"
            />
          ) : (
            <AlertTriangle
              className="h-4 w-4 text-amber-glow"
              aria-hidden="true"
            />
          )}
          {evalResult.passed
            ? "PR GATE ARMED · SANDBOXED, BUDGET-CAPPED & RUNAWAY-PROOF"
            : !evalResult.safetyCompliant
              ? "UNSAFE CI CONFIG — Enable --sandbox and keep --dangerously-skip-permissions OFF"
              : !evalResult.withinTargetCaps
                ? `Tighten caps to <= ${lab.targetMaxTurns} turns and <= $${lab.targetMaxBudgetUsd.toFixed(2)} USD to catch runaway PR spikes`
                : !evalResult.healthyScenarioPasses
                  ? "Caps are too tight for healthy PR reviews — allow enough turns/time/budget for clean SHIP runs"
                  : "Tune circuit breakers so runaway spikes halt automatically"}
        </span>
      </div>
    </div>
  );
}

type GlassContrastLab = Extract<MicroLab, { kind: "glass-contrast-lab" }>;

/** Spec §5.2: learner must reach `pass` with a fill alpha of at least 0.1. */
const GLASS_LAB_MIN_COMPLETE_ALPHA = 0.1;
/** Spec §5.3 golden path starts at alpha 0.20. */
const GLASS_LAB_INITIAL_ALPHA = 0.2;
const FLOAT_EPSILON = 1e-9;

function clampGlassAlpha(lab: GlassContrastLab, value: number): number {
  return Math.min(lab.alphaMax, Math.max(lab.alphaMin, value));
}

function GlassContrastLabView({
  lab,
  learningDepthMode,
  isCompleted,
  onMarkComplete,
}: {
  lab: GlassContrastLab;
  learningDepthMode: LearningDepthMode;
  isCompleted: boolean;
  onMarkComplete: (labId: string) => void;
}) {
  const initialAlpha = clampGlassAlpha(lab, GLASS_LAB_INITIAL_ALPHA);
  const [textId, setTextId] = useState<string>(lab.textOptions[0].id);
  const [fillId, setFillId] = useState<string>(lab.fillOptions[0].id);
  const [alpha, setAlpha] = useState<number>(initialAlpha);

  const textOption =
    lab.textOptions.find((o) => o.id === textId) ?? lab.textOptions[0];
  const fillOption =
    lab.fillOptions.find((o) => o.id === fillId) ?? lab.fillOptions[0];

  const result = useMemo(
    () =>
      evaluateGlassContrast({
        stops: lab.backdropStops,
        textHex: textOption.hex,
        fillHex: fillOption.hex,
        alpha,
        passThreshold: lab.passThreshold,
      }),
    [lab.backdropStops, lab.passThreshold, textOption.hex, fillOption.hex, alpha],
  );

  const canComplete =
    result.pass && alpha + FLOAT_EPSILON >= GLASS_LAB_MIN_COMPLETE_ALPHA;
  const minRatioLabel = result.minRatio.toFixed(2);
  const alphaLabel = alpha.toFixed(2);
  const isEli5 = learningDepthMode === "eli5";

  const handleReset = () => {
    setTextId(lab.textOptions[0].id);
    setFillId(lab.fillOptions[0].id);
    setAlpha(initialAlpha);
  };

  const gradientStyle = {
    backgroundImage: `linear-gradient(90deg, ${lab.backdropStops.join(", ")})`,
  };

  return (
    <div data-testid="glass-lab-root">
      <LabHeader
        lab={lab}
        learningDepthMode={learningDepthMode}
        isCompleted={isCompleted}
        passed={canComplete}
        onReset={handleReset}
      />

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Column 1: controls */}
        <div className="space-y-4 lg:col-span-5">
          <fieldset className="rounded-xl border border-glass-border bg-void-950/75 p-4">
            <legend className="px-1 font-mono text-xs font-semibold text-cyan-glow">
              Text color
            </legend>
            <div className="mt-1 grid grid-cols-1 gap-2 sm:grid-cols-2">
              {lab.textOptions.map((option) => {
                const inputId = `${lab.id}-text-${option.id}`;
                const checked = option.id === textOption.id;
                return (
                  <label
                    key={option.id}
                    htmlFor={inputId}
                    className={`flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border px-3 py-2 text-xs transition-colors has-focus-visible:ring-2 has-focus-visible:ring-cyan-glow ${
                      checked
                        ? "border-cyan-glow/75 bg-cyan-glow/15 text-ink-primary"
                        : "border-glass-border bg-void-900/70 text-ink-secondary hover:border-cyan-glow/45 hover:text-ink-primary"
                    }`}
                  >
                    <input
                      id={inputId}
                      type="radio"
                      name={`${lab.id}-text`}
                      value={option.id}
                      checked={checked}
                      onChange={() => setTextId(option.id)}
                      data-testid={`glass-lab-text-option-${option.id}`}
                      className="h-4 w-4 shrink-0 accent-cyan-glow focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-glow"
                    />
                    <span
                      aria-hidden="true"
                      className="h-4 w-4 shrink-0 rounded-full border border-glass-border"
                      style={{ backgroundColor: option.hex }}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block font-semibold">{option.label}</span>
                      <span className="block font-mono text-ink-muted">
                        {option.hex.toUpperCase()}
                      </span>
                    </span>
                  </label>
                );
              })}
            </div>
          </fieldset>

          <fieldset className="rounded-xl border border-glass-border bg-void-950/75 p-4">
            <legend className="px-1 font-mono text-xs font-semibold text-violet-glow">
              Glass fill color
            </legend>
            <div className="mt-1 grid grid-cols-1 gap-2 sm:grid-cols-2">
              {lab.fillOptions.map((option) => {
                const inputId = `${lab.id}-fill-${option.id}`;
                const checked = option.id === fillOption.id;
                return (
                  <label
                    key={option.id}
                    htmlFor={inputId}
                    className={`flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border px-3 py-2 text-xs transition-colors has-focus-visible:ring-2 has-focus-visible:ring-cyan-glow ${
                      checked
                        ? "border-violet-glow/75 bg-violet-glow/15 text-ink-primary"
                        : "border-glass-border bg-void-900/70 text-ink-secondary hover:border-violet-glow/45 hover:text-ink-primary"
                    }`}
                  >
                    <input
                      id={inputId}
                      type="radio"
                      name={`${lab.id}-fill`}
                      value={option.id}
                      checked={checked}
                      onChange={() => setFillId(option.id)}
                      data-testid={`glass-lab-fill-option-${option.id}`}
                      className="h-4 w-4 shrink-0 accent-cyan-glow focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-glow"
                    />
                    <span
                      aria-hidden="true"
                      className="h-4 w-4 shrink-0 rounded-full border border-glass-border"
                      style={{ backgroundColor: option.hex }}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block font-semibold">{option.label}</span>
                      <span className="block font-mono text-ink-muted">
                        {option.hex.toUpperCase()}
                      </span>
                    </span>
                  </label>
                );
              })}
            </div>
          </fieldset>

          <div className="rounded-xl border border-glass-border bg-void-950/75 p-4">
            <div className="flex items-center justify-between gap-2 text-xs">
              <label
                htmlFor={`${lab.id}-alpha`}
                className="font-semibold text-ink-primary"
              >
                Glass fill opacity (alpha)
              </label>
              <span className="font-mono text-cyan-glow">{alphaLabel}</span>
            </div>
            <input
              id={`${lab.id}-alpha`}
              type="range"
              min={lab.alphaMin}
              max={lab.alphaMax}
              step={lab.alphaStep}
              value={alpha}
              onChange={(e) => setAlpha(clampGlassAlpha(lab, Number(e.target.value)))}
              aria-valuetext={`alpha ${alphaLabel}, minimum contrast ${minRatioLabel} to 1`}
              data-testid="glass-lab-alpha-slider"
              className="mt-2 w-full accent-cyan-glow focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-glow"
            />
            <p className="mt-2 text-xs text-ink-muted">
              {isEli5
                ? "Low alpha = clear glass you can see through. High alpha = frosted glass that hides more of the gradient."
                : `Fill is composited source-over onto every backdrop sample; complete requires PASS at alpha >= ${GLASS_LAB_MIN_COMPLETE_ALPHA.toFixed(1)}.`}
            </p>
          </div>
        </div>

        {/* Column 2: backdrop swatches + verdicts */}
        <div className="space-y-4 lg:col-span-7">
          <div className="rounded-xl border border-glass-border bg-void-950/75 p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 font-mono text-xs font-semibold text-cyan-glow">
                <Layers className="h-3.5 w-3.5" aria-hidden="true" />
                Glass over the backdrop gradient
              </span>
              <span className="font-mono text-xs text-ink-muted">
                worst point {result.worstStopHex.toUpperCase()}
              </span>
            </div>

            <div
              aria-hidden="true"
              className="relative h-10 overflow-hidden rounded-lg border border-glass-border"
              style={gradientStyle}
            >
              <div
                className="absolute inset-0"
                style={{ backgroundColor: fillOption.hex, opacity: alpha }}
              />
              <span
                className="relative flex h-full items-center justify-center text-sm font-semibold"
                style={{ color: textOption.hex }}
              >
                Glass card text
              </span>
            </div>

            <ul
              aria-label="Contrast at each backdrop stop"
              className="mt-3 grid grid-cols-3 gap-2"
            >
              {result.perStop.map((stop, index) => {
                const stopRatio = stop.ratio.toFixed(2);
                const stopPass = stop.ratio >= lab.passThreshold;
                return (
                  <li
                    key={`${stop.hex}-${index}`}
                    data-testid={`glass-lab-stop-${index}`}
                    aria-label={`Backdrop stop ${index + 1} ${stop.hex.toUpperCase()}: contrast ${stopRatio} to 1, ${stopPass ? "pass" : "fail"}`}
                    className="flex h-28 flex-col overflow-hidden rounded-lg border border-glass-border sm:h-24"
                  >
                    <div
                      className="relative flex-1"
                      style={{ backgroundColor: stop.hex }}
                    >
                      <div
                        className="absolute inset-0"
                        style={{ backgroundColor: fillOption.hex, opacity: alpha }}
                      />
                      <span
                        aria-hidden="true"
                        className="relative flex h-full items-center justify-center text-base font-bold"
                        style={{ color: textOption.hex }}
                      >
                        Aa
                      </span>
                    </div>
                    <div
                      aria-hidden="true"
                      className="flex h-11 flex-col items-start justify-center gap-0 bg-void-900 px-2 font-mono text-xs text-ink-secondary sm:h-7 sm:flex-row sm:items-center sm:justify-between sm:gap-1"
                    >
                      <span className="truncate">{stop.hex.toUpperCase()}</span>
                      <span
                        className={`inline-flex items-center gap-0.5 font-bold ${
                          stopPass ? "text-emerald-glow" : "text-rose-glow"
                        }`}
                      >
                        {stopPass ? (
                          <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                        ) : (
                          <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                        )}
                        {stopRatio}
                      </span>
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>

          <div
            data-testid="glass-lab-linter-claim"
            className="rounded-xl border border-amber-glow/50 bg-amber-glow/10 p-4 text-xs text-ink-primary"
          >
            <p className="inline-flex items-center gap-1.5 font-mono font-semibold text-amber-glow">
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              Linter says {lab.linterClaimRatio.toFixed(2)}:1 vs. reality{" "}
              {minRatioLabel}:1
            </p>
            <p className="mt-1.5 leading-relaxed text-ink-secondary">
              {isEli5
                ? "A checker that only compares the glass color with the text color never looks behind the glass, so its number tells you nothing about what people actually see."
                : "A solid-pair linter scores the fill against the text and ignores the backdrop. The real figure is the worst blended point along the gradient, which is what this lab and the bridge gate measure."}
            </p>
          </div>

          <div
            aria-live="polite"
            className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 text-xs ${
              result.pass
                ? "border-emerald-glow/50 bg-emerald-glow/10 text-ink-primary"
                : "border-rose-glow/50 bg-rose-glow/10 text-ink-primary"
            }`}
          >
            <span
              data-testid="glass-lab-min-ratio"
              className="inline-flex items-center gap-2 font-mono font-bold"
            >
              {result.pass ? (
                <ShieldCheck className="h-4 w-4 text-emerald-glow" aria-hidden="true" />
              ) : (
                <AlertTriangle className="h-4 w-4 text-rose-glow" aria-hidden="true" />
              )}
              Minimum contrast {minRatioLabel}:1 · {result.pass ? "PASS" : "FAIL"}{" "}
              (needs {lab.passThreshold.toFixed(1)}:1)
            </span>
            <button
              type="button"
              data-testid="glass-lab-complete"
              disabled={!canComplete}
              onClick={() => onMarkComplete(lab.id)}
              className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-emerald-glow/60 bg-emerald-glow/15 px-3 py-1.5 font-semibold text-ink-primary transition-colors hover:bg-emerald-glow/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-glow disabled:cursor-not-allowed disabled:border-glass-border disabled:bg-void-900 disabled:text-ink-muted"
            >
              <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
              {isCompleted ? "Lab completed" : "Mark lab complete"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

type ImageBriefTabId = "anatomy" | "rewrite" | "signoff";

const IMAGE_BRIEF_TABS: readonly {
  id: ImageBriefTabId;
  roundLabel: string;
  label: string;
}[] = [
  { id: "anatomy", roundLabel: "Round 1", label: "Prompt Anatomy" },
  { id: "rewrite", roundLabel: "Round 2", label: "Brief Linter Rewrite" },
  { id: "signoff", roundLabel: "Round 3", label: "Human-Lit Sign-off" },
];

const ANATOMY_SLOT_OPTIONS: readonly { value: string; label: string }[] = [
  { value: "", label: "Select a formula slot..." },
  { value: "subject", label: "Subject — who or what" },
  { value: "action", label: "Action — what is happening" },
  { value: "location", label: "Location — setting & time" },
  { value: "composition", label: "Composition — framing & lens" },
  { value: "style", label: "Style — visual look & mood" },
];

function ImageBriefLabView({
  lab,
  learningDepthMode,
  isCompleted,
  onMarkComplete,
}: {
  lab: ImageBriefLab;
  learningDepthMode: LearningDepthMode;
  isCompleted: boolean;
  onMarkComplete: (labId: string) => void;
}) {
  const [activeTab, setActiveTab] = useState<ImageBriefTabId>("anatomy");
  const [anatomyAnswers, setAnatomyAnswers] = useState<Record<string, string>>(
    {},
  );
  const [rewriteText, setRewriteText] = useState<string>("");
  const [signoffAnswers, setSignoffAnswers] = useState<Record<string, string>>(
    {},
  );

  const tabButtonRefs = useRef<
    Record<ImageBriefTabId, HTMLButtonElement | null>
  >({
    anatomy: null,
    rewrite: null,
    signoff: null,
  });

  const evalResult = useMemo(
    () =>
      evaluateImageBriefLab(lab, {
        anatomyAnswers,
        rewriteText,
        signoffAnswers,
      }),
    [lab, anatomyAnswers, rewriteText, signoffAnswers],
  );

  useEdgeTriggeredLabCompletion(evalResult.passed, lab.id, onMarkComplete);

  const handleReset = () => {
    setActiveTab("anatomy");
    setAnatomyAnswers({});
    setRewriteText("");
    setSignoffAnswers({});
  };

  const handleTabKeyDown = (
    event: KeyboardEvent<HTMLButtonElement>,
    index: number,
  ) => {
    let nextIndex: number | null = null;
    if (event.key === "ArrowRight") {
      nextIndex = (index + 1) % IMAGE_BRIEF_TABS.length;
    } else if (event.key === "ArrowLeft") {
      nextIndex =
        (index - 1 + IMAGE_BRIEF_TABS.length) % IMAGE_BRIEF_TABS.length;
    } else if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = IMAGE_BRIEF_TABS.length - 1;
    }

    if (nextIndex !== null) {
      event.preventDefault();
      const nextTab = IMAGE_BRIEF_TABS[nextIndex].id;
      setActiveTab(nextTab);
      tabButtonRefs.current[nextTab]?.focus();
    }
  };

  const roundPassedMap: Record<ImageBriefTabId, boolean> = {
    anatomy: evalResult.anatomy.passed,
    rewrite: evalResult.rewritePassed,
    signoff: evalResult.signoff.passed,
  };

  const isEli5 = learningDepthMode === "eli5";

  return (
    <div data-testid="image-brief-lab">
      <LabHeader
        lab={lab}
        learningDepthMode={learningDepthMode}
        isCompleted={isCompleted}
        passed={evalResult.passed}
        onReset={handleReset}
      />

      <p className="mb-4 text-xs leading-relaxed text-ink-secondary">
        {lab.instructions}
      </p>

      {/* WAI-ARIA Tablist (strictly role="tab" children paired with role="tabpanel") */}
      <div
        role="tablist"
        aria-label="Image Brief Lab rounds"
        className="mb-4 flex flex-col gap-2 sm:flex-row"
      >
        {IMAGE_BRIEF_TABS.map((tab, index) => {
          const isSelected = activeTab === tab.id;
          const isRoundDone = roundPassedMap[tab.id];
          return (
            <button
              key={tab.id}
              ref={(el) => {
                tabButtonRefs.current[tab.id] = el;
              }}
              id={`${lab.id}-tab-${tab.id}`}
              type="button"
              role="tab"
              aria-selected={isSelected}
              aria-controls={`${lab.id}-panel-${tab.id}`}
              tabIndex={isSelected ? 0 : -1}
              data-testid={`image-brief-lab-tab-${tab.id}`}
              onClick={() => setActiveTab(tab.id)}
              onKeyDown={(event) => handleTabKeyDown(event, index)}
              className={`flex min-h-11 flex-1 cursor-pointer items-center justify-between gap-2 rounded-xl border px-3.5 py-2 text-left text-xs font-semibold transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-glow ${
                isSelected
                  ? "border-violet-glow/80 bg-violet-glow/15 text-ink-primary"
                  : "border-glass-border bg-void-900/75 text-ink-secondary hover:border-cyan-glow/55 hover:text-ink-primary"
              }`}
            >
              <span className="flex flex-col gap-0.5">
                <span className="font-mono text-xs text-cyan-glow">
                  {tab.roundLabel}
                </span>
                <span>{tab.label}</span>
              </span>
              <span
                className={`rounded-full border px-2 py-0.5 font-mono text-xs ${
                  isRoundDone
                    ? "border-emerald-glow/55 bg-emerald-glow/15 text-emerald-glow"
                    : "border-glass-border bg-void-950/80 text-ink-muted"
                }`}
              >
                {isRoundDone ? "PASS" : "TODO"}
              </span>
            </button>
          );
        })}
      </div>

      {/* Round 1: Prompt Anatomy */}
      <div
        id={`${lab.id}-panel-anatomy`}
        role="tabpanel"
        aria-labelledby={`${lab.id}-tab-anatomy`}
        hidden={activeTab !== "anatomy"}
        className="space-y-3"
      >
        <p className="text-xs text-ink-secondary">
          {isEli5
            ? "Match each piece of the scene description to its job in the 5-part Nano Banana prompt formula."
            : "Classify every prompt fragment into its canonical brief slot (subject, action, location, composition, or style)."}
        </p>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {lab.anatomy.fragments.map((fragment, idx) => {
            const selectId = `${lab.id}-fragment-${fragment.id}`;
            const score = evalResult.anatomy.perFragment[idx];
            const hasSelection = score.selected.length > 0;
            return (
              <div
                key={fragment.id}
                className={`rounded-xl border p-3.5 transition-colors motion-reduce:transition-none ${
                  hasSelection
                    ? score.correct
                      ? "border-emerald-glow/55 bg-emerald-glow/10"
                      : "border-amber-glow/55 bg-amber-glow/10"
                    : "border-glass-border bg-void-950/75"
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <label
                    htmlFor={selectId}
                    className="text-xs leading-relaxed font-semibold text-ink-primary"
                  >
                    &ldquo;{fragment.text}&rdquo;
                  </label>
                  {hasSelection && (
                    <span
                      className={`shrink-0 rounded-full border px-2 py-0.5 font-mono text-xs font-semibold ${
                        score.correct
                          ? "border-emerald-glow/50 bg-emerald-glow/15 text-emerald-glow"
                          : "border-amber-glow/50 bg-amber-glow/15 text-amber-glow"
                      }`}
                    >
                      {score.correct ? "Correct" : "Try again"}
                    </span>
                  )}
                </div>
                <select
                  id={selectId}
                  data-testid={`image-brief-lab-fragment-${fragment.id}`}
                  value={score.selected}
                  onChange={(event) =>
                    setAnatomyAnswers((prev) => ({
                      ...prev,
                      [fragment.id]: event.target.value,
                    }))
                  }
                  className="mt-2.5 min-h-11 w-full rounded-lg border border-glass-border bg-void-900 px-3 py-2 text-xs text-ink-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-glow"
                >
                  {ANATOMY_SLOT_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            );
          })}
        </div>
      </div>

      {/* Round 2: Brief Linter Rewrite */}
      <div
        id={`${lab.id}-panel-rewrite`}
        role="tabpanel"
        aria-labelledby={`${lab.id}-tab-rewrite`}
        hidden={activeTab !== "rewrite"}
        className="space-y-3"
      >
        <div className="space-y-2">
          <span className="block font-mono text-xs font-semibold text-cyan-glow">
            Load a flawed seed prompt to inspect linter rules:
          </span>
          <div className="flex flex-wrap gap-2">
            {lab.rewrite.seeds.map((seed) => (
              <button
                key={seed.id}
                type="button"
                onClick={() => setRewriteText(seed.text)}
                className="glass-pill cursor-pointer rounded-xl px-3 py-1.5 text-left text-xs font-medium text-ink-primary transition-colors motion-reduce:transition-none hover:border-cyan-glow/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-glow"
              >
                Load: &ldquo;{seed.text}&rdquo;
              </button>
            ))}
          </div>
        </div>

        <div className="rounded-xl border border-glass-border bg-void-950/75 p-4">
          <label
            htmlFor={`${lab.id}-rewrite-input`}
            className="mb-2 block text-xs font-semibold text-ink-primary"
          >
            Prompt under review (rewrite until 0 findings)
          </label>
          <textarea
            id={`${lab.id}-rewrite-input`}
            data-testid="image-brief-lab-rewrite-input"
            rows={4}
            value={rewriteText}
            onChange={(event) => setRewriteText(event.target.value)}
            placeholder="Load a seed above or type a Nano Banana prompt starting with a directive verb (e.g. Photograph, Render, Design)..."
            aria-invalid={evalResult.rewriteFindings.length > 0}
            aria-describedby={`${lab.id}-findings-region`}
            className="w-full rounded-xl border border-glass-border bg-void-900 p-3 font-mono text-xs leading-relaxed text-ink-primary placeholder:text-ink-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-glow"
          />

          <div
            id={`${lab.id}-findings-region`}
            data-testid="image-brief-lab-findings"
            aria-live="polite"
            className="mt-3 space-y-2"
          >
            {!evalResult.rewriteHasText ? (
              <p className="rounded-lg border border-glass-border bg-void-900/70 px-3 py-2 text-xs text-ink-secondary">
                Paste or load a seed prompt to run the deterministic{" "}
                <code className="font-mono text-cyan-glow">
                  brief-lint-rules.json
                </code>{" "}
                checks live.
              </p>
            ) : evalResult.rewriteFindings.length === 0 ? (
              <div className="flex items-center gap-2 rounded-lg border border-emerald-glow/55 bg-emerald-glow/15 px-3 py-2.5 text-xs font-semibold text-emerald-glow">
                <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>0 findings — ready to compose!</span>
              </div>
            ) : (
              <ul className="space-y-2" aria-label="Prompt lint findings">
                {evalResult.rewriteFindings.map((finding) => {
                  const isError = finding.severity === "error";
                  return (
                    <li
                      key={finding.code}
                      className={`rounded-lg border px-3 py-2.5 text-xs ${
                        isError
                          ? "border-rose-glow/55 bg-rose-glow/12 text-ink-primary"
                          : "border-amber-glow/55 bg-amber-glow/12 text-ink-primary"
                      }`}
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`font-mono font-bold ${
                            isError ? "text-rose-glow" : "text-amber-glow"
                          }`}
                        >
                          {finding.code}
                        </span>
                        <span className="rounded-full border border-glass-border bg-void-950/80 px-2 py-0.5 font-mono text-xs uppercase text-ink-secondary">
                          {finding.severity}
                        </span>
                      </div>
                      <p className="mt-1 text-ink-primary">{finding.message}</p>
                      <p className="mt-1 text-ink-secondary">
                        <strong className="font-semibold text-cyan-glow">
                          Fix hint:
                        </strong>{" "}
                        {finding.fixHint}
                      </p>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>
      </div>

      {/* Round 3: Human-Lit Sign-off Classification */}
      <div
        id={`${lab.id}-panel-signoff`}
        role="tabpanel"
        aria-labelledby={`${lab.id}-tab-signoff`}
        hidden={activeTab !== "signoff"}
        className="space-y-3"
      >
        <p className="text-xs text-ink-secondary">
          {isEli5
            ? "Pick Lights-Out when an asset has zero high-risk tags. Pick Human-Lit whenever a human must confirm the image before shipping."
            : "Classify each visual asset by its governance gate: any Human-Lit tag (hero, real-person, logo-trademark, grounded-claim, localized-copy) requires force_ask sign-off."}
        </p>

        <div className="space-y-3">
          {lab.signoff.cases.map((item, idx) => {
            const score = evalResult.signoff.perCase[idx];
            const hasSelection = score.selected.length > 0;
            return (
              <fieldset
                key={item.id}
                data-testid={`image-brief-lab-signoff-${item.id}`}
                className={`rounded-xl border p-4 transition-colors motion-reduce:transition-none ${
                  hasSelection
                    ? score.correct
                      ? "border-emerald-glow/55 bg-emerald-glow/10"
                      : "border-amber-glow/55 bg-amber-glow/10"
                    : "border-glass-border bg-void-950/75"
                }`}
              >
                <legend className="px-1 text-xs font-semibold text-ink-primary">
                  {item.description}
                </legend>
                <div className="mt-1.5 mb-3 flex flex-wrap items-center gap-1.5">
                  <span className="font-mono text-xs text-ink-muted">
                    Tags:
                  </span>
                  {item.tags.length > 0 ? (
                    item.tags.map((tag) => (
                      <span
                        key={tag}
                        className="rounded-full border border-violet-glow/45 bg-violet-glow/15 px-2 py-0.5 font-mono text-xs text-violet-glow"
                      >
                        {tag}
                      </span>
                    ))
                  ) : (
                    <span className="rounded-full border border-glass-border bg-void-900/80 px-2 py-0.5 font-mono text-xs text-ink-secondary">
                      none
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {(
                    [
                      {
                        value: "lights-out",
                        label: "Lights-Out (Auto gate)",
                      },
                      {
                        value: "human-lit",
                        label: "Human-Lit (force_ask sign-off)",
                      },
                    ] as const
                  ).map((choice) => {
                    const inputId = `${lab.id}-signoff-${item.id}-${choice.value}`;
                    const checked = score.selected === choice.value;
                    return (
                      <label
                        key={choice.value}
                        htmlFor={inputId}
                        className={`flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border px-3 py-2 text-xs font-medium transition-colors motion-reduce:transition-none has-focus-visible:ring-2 has-focus-visible:ring-cyan-glow ${
                          checked
                            ? "border-cyan-glow/75 bg-cyan-glow/15 text-ink-primary"
                            : "border-glass-border bg-void-900/75 text-ink-secondary hover:border-cyan-glow/50 hover:text-ink-primary"
                        }`}
                      >
                        <input
                          id={inputId}
                          type="radio"
                          name={`${lab.id}-signoff-${item.id}`}
                          value={choice.value}
                          checked={checked}
                          onChange={() =>
                            setSignoffAnswers((prev) => ({
                              ...prev,
                              [item.id]: choice.value,
                            }))
                          }
                          className="h-4 w-4 shrink-0 accent-cyan-glow focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-glow"
                        />
                        <span>{choice.label}</span>
                      </label>
                    );
                  })}
                </div>
              </fieldset>
            );
          })}
        </div>
      </div>

      {/* Score Summary Bar */}
      <div
        data-testid="image-brief-lab-score"
        aria-live="polite"
        className={`mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border px-4 py-3 text-xs ${
          evalResult.passed
            ? "border-emerald-glow/55 bg-emerald-glow/12 text-ink-primary"
            : "border-glass-border bg-void-900/75 text-ink-primary"
        }`}
      >
        <div className="flex flex-wrap items-center gap-3 font-mono">
          <span>
            Anatomy:{" "}
            <strong className="text-cyan-glow">
              {evalResult.anatomy.correct}/{evalResult.anatomy.total}
            </strong>
          </span>
          <span>·</span>
          <span>
            Rewrite:{" "}
            <strong
              className={
                evalResult.rewritePassed
                  ? "text-emerald-glow"
                  : "text-amber-glow"
              }
            >
              {evalResult.rewritePassed
                ? "PASS (0 findings)"
                : evalResult.rewriteHasText
                  ? `${evalResult.rewriteFindings.length} finding(s)`
                  : "Pending"}
            </strong>
          </span>
          <span>·</span>
          <span>
            Sign-off:{" "}
            <strong className="text-violet-glow">
              {evalResult.signoff.correct}/{evalResult.signoff.total}
            </strong>
          </span>
        </div>

        <span
          className={`inline-flex items-center gap-1.5 font-mono font-bold ${
            evalResult.passed ? "text-emerald-glow" : "text-cyan-glow"
          }`}
        >
          {evalResult.passed ? (
            <>
              <ShieldCheck className="h-4 w-4" aria-hidden="true" />
              All 3 rounds passed · Progress saved
            </>
          ) : (
            "Complete all 3 rounds to pass"
          )}
        </span>
      </div>
    </div>
  );
}

type A11yOraclePanelId = "hiding" | "contrast" | "triage";

const A11Y_ORACLE_PANELS: ReadonlyArray<{
  id: A11yOraclePanelId;
  stepLabel: string;
  label: string;
}> = [
  { id: "hiding", stepLabel: "Panel 1", label: "Tree vs Pixels" },
  { id: "contrast", stepLabel: "Panel 2", label: "D1 Contrast Oracle" },
  { id: "triage", stepLabel: "Panel 3", label: "Gate Triage" },
];

function A11yOracleLabView({
  lab,
  learningDepthMode,
  isCompleted,
  onMarkComplete,
}: {
  lab: A11yOracleLab;
  learningDepthMode: LearningDepthMode;
  isCompleted: boolean;
  onMarkComplete: (labId: string) => void;
}) {
  const [activePanel, setActivePanel] = useState<A11yOraclePanelId>("hiding");
  const [hidingAnswers, setHidingAnswers] = useState<
    Record<string, A11yHidingPrediction>
  >({});
  const [contrastAnswers, setContrastAnswers] = useState<
    Record<string, A11yContrastDiagnosis | undefined>
  >({});
  const [triageAnswers, setTriageAnswers] = useState<
    Record<string, A11yTriageVerdict | undefined>
  >({});

  const evalResult = useMemo(
    () =>
      evaluateA11yOracleLab(lab, {
        hidingAnswers,
        contrastAnswers,
        triageAnswers,
      }),
    [lab, hidingAnswers, contrastAnswers, triageAnswers],
  );

  useEdgeTriggeredLabCompletion(evalResult.passed, lab.id, onMarkComplete);

  const handleReset = () => {
    setActivePanel("hiding");
    setHidingAnswers({});
    setContrastAnswers({});
    setTriageAnswers({});
  };

  const panelPassedMap: Record<A11yOraclePanelId, boolean> = {
    hiding: evalResult.hidingPassed,
    contrast: evalResult.contrastPassed,
    triage: evalResult.triagePassed,
  };

  const isEli5 = learningDepthMode === "eli5";

  return (
    <div data-testid="a11y-oracle-lab">
      <LabHeader
        lab={lab}
        learningDepthMode={learningDepthMode}
        isCompleted={isCompleted}
        passed={evalResult.passed}
        onReset={handleReset}
      />

      <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-glass-border bg-void-950/65 px-3.5 py-2.5">
        <p className="text-xs leading-relaxed text-ink-secondary">
          {isEli5
            ? "Test three real accessibility checks: what screen readers see, how see-through cards affect contrast, and which issues block a release."
            : lab.subtitle}
        </p>
        <span
          data-testid="a11y-lab-score"
          aria-live="polite"
          className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1 font-mono text-xs font-semibold ${
            evalResult.passed
              ? "border-emerald-glow/55 bg-emerald-glow/15 text-emerald-glow"
              : "border-cyan-glow/40 bg-cyan-glow/10 text-cyan-glow"
          }`}
        >
          {evalResult.passed ? (
            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
          ) : (
            <Gauge className="h-3.5 w-3.5" aria-hidden="true" />
          )}
          {evalResult.correctCount}/{evalResult.totalCount} verified (
          {evalResult.scorePercent}%)
        </span>
      </div>

      {/* Section switcher using role="group" + aria-pressed (WCAG 2.2 AA compliant) */}
      <div
        role="group"
        aria-label="Accessibility Oracle Lab sections"
        className="mb-4 flex flex-col gap-2 sm:flex-row"
      >
        {A11Y_ORACLE_PANELS.map((panel) => {
          const isSelected = activePanel === panel.id;
          const isPanelPassed = panelPassedMap[panel.id];
          return (
            <button
              key={panel.id}
              type="button"
              aria-pressed={isSelected}
              data-testid={`a11y-lab-panel-btn-${panel.id}`}
              onClick={() => setActivePanel(panel.id)}
              className={`flex min-h-11 flex-1 cursor-pointer items-center justify-between gap-2 rounded-xl border px-3.5 py-2 text-left text-xs font-semibold transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-glow ${
                isSelected
                  ? "border-emerald-glow/80 bg-emerald-glow/15 text-ink-primary"
                  : "border-glass-border bg-void-900/75 text-ink-secondary hover:border-cyan-glow/55 hover:text-ink-primary"
              }`}
            >
              <span className="flex flex-col gap-0.5">
                <span className="font-mono text-xs text-cyan-glow">
                  {panel.stepLabel}
                </span>
                <span>{panel.label}</span>
              </span>
              <span
                className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-xs ${
                  isPanelPassed
                    ? "border-emerald-glow/55 bg-emerald-glow/15 text-emerald-glow"
                    : "border-glass-border bg-void-950/75 text-ink-muted"
                }`}
              >
                {isPanelPassed && (
                  <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                )}
                {isPanelPassed ? "Pass" : "Open"}
              </span>
            </button>
          );
        })}
      </div>

      {/* Fixed-height container prevents CLS across viewports */}
      <div className="min-h-[24rem] space-y-3">
        {activePanel === "hiding" && (
          <div className="space-y-3" aria-label="CSS hiding semantics drill">
            {lab.hidingCases.map((item, idx) => {
              const result = evalResult.hidingResults[idx];
              const current = hidingAnswers[item.id] ?? {};
              const treeSelectId = `${lab.id}-hiding-tree-${item.id}`;
              const tabSelectId = `${lab.id}-hiding-tab-${item.id}`;

              return (
                <div
                  key={item.id}
                  data-testid={`a11y-lab-hiding-${item.id}`}
                  className="rounded-xl border border-glass-border bg-void-900/60 p-3.5"
                >
                  <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                    <code className="rounded-md border border-glass-border bg-void-950/90 px-2.5 py-1 font-mono text-xs text-cyan-glow">
                      {item.cssRule}
                    </code>
                    <span className="rounded-full border border-glass-border bg-void-950/75 px-2.5 py-0.5 font-mono text-xs text-ink-secondary">
                      {item.visibleOnScreen
                        ? "Visible on screen"
                        : "Visually hidden"}
                    </span>
                  </div>

                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="space-y-1">
                      <label
                        htmlFor={treeSelectId}
                        className="block text-xs font-medium text-ink-primary"
                      >
                        In Accessibility Tree?
                      </label>
                      <select
                        id={treeSelectId}
                        value={
                          current.inAccessibilityTree === true
                            ? "true"
                            : current.inAccessibilityTree === false
                              ? "false"
                              : ""
                        }
                        onChange={(event) => {
                          const val = event.target.value;
                          setHidingAnswers((prev) => ({
                            ...prev,
                            [item.id]: {
                              ...prev[item.id],
                              inAccessibilityTree:
                                val === "" ? null : val === "true",
                            },
                          }));
                        }}
                        className="min-h-11 w-full rounded-lg border border-glass-border bg-void-950/90 px-3 py-2 text-xs text-ink-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-glow"
                      >
                        <option value="">Select tree visibility…</option>
                        <option value="true">
                          Yes — exposed to screen readers
                        </option>
                        <option value="false">
                          No — removed from accessibility tree
                        </option>
                      </select>
                    </div>

                    <div className="space-y-1">
                      <label
                        htmlFor={tabSelectId}
                        className="block text-xs font-medium text-ink-primary"
                      >
                        In Keyboard Tab Order?
                      </label>
                      <select
                        id={tabSelectId}
                        value={
                          current.inTabOrder === true
                            ? "true"
                            : current.inTabOrder === false
                              ? "false"
                              : ""
                        }
                        onChange={(event) => {
                          const val = event.target.value;
                          setHidingAnswers((prev) => ({
                            ...prev,
                            [item.id]: {
                              ...prev[item.id],
                              inTabOrder: val === "" ? null : val === "true",
                            },
                          }));
                        }}
                        className="min-h-11 w-full rounded-lg border border-glass-border bg-void-950/90 px-3 py-2 text-xs text-ink-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-glow"
                      >
                        <option value="">Select keyboard focusability…</option>
                        <option value="true">Yes — reachable via Tab</option>
                        <option value="false">No — skipped by Tab</option>
                      </select>
                    </div>
                  </div>

                  {result?.answered && (
                    <div
                      className={`mt-2.5 flex items-start gap-2 rounded-lg border px-3 py-2 text-xs ${
                        result.correct
                          ? "border-emerald-glow/45 bg-emerald-glow/10 text-emerald-glow"
                          : "border-rose-glow/45 bg-rose-glow/10 text-rose-glow"
                      }`}
                    >
                      {result.correct ? (
                        <CheckCircle2
                          className="mt-0.5 h-4 w-4 shrink-0"
                          aria-hidden="true"
                        />
                      ) : (
                        <XCircle
                          className="mt-0.5 h-4 w-4 shrink-0"
                          aria-hidden="true"
                        />
                      )}
                      <div>
                        <span className="font-semibold">
                          {result.correct ? "Correct: " : "Incorrect: "}
                        </span>
                        <span className="text-ink-secondary">
                          {item.explanation}
                        </span>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {activePanel === "contrast" && (
          <div className="space-y-3" aria-label="D1 contrast oracle drill">
            {lab.contrastCases.map((item, idx) => {
              const result = evalResult.contrastResults[idx];
              const selectId = `${lab.id}-contrast-${item.id}`;
              const selected = contrastAnswers[item.id] ?? "";

              return (
                <div
                  key={item.id}
                  data-testid={`a11y-lab-contrast-${item.id}`}
                  className="rounded-xl border border-glass-border bg-void-900/60 p-3.5"
                >
                  <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-ink-primary">
                      {item.label}
                    </span>
                    <span className="font-mono text-xs text-ink-secondary">
                      text {item.textHex} · bg {item.elementBgCss} over{" "}
                      {item.ancestorBgHex} (α={item.fillAlpha})
                    </span>
                  </div>

                  <div className="mb-3 grid gap-2 sm:grid-cols-2">
                    <div className="rounded-lg border border-glass-border bg-void-950/75 px-3 py-2 text-xs">
                      <span className="block font-mono text-ink-muted">
                        Naive Checker (D1 Bug)
                      </span>
                      <span className="font-mono font-semibold text-amber-glow">
                        {item.naiveRatio.toFixed(2)}:1 (
                        {result?.naivePassesAa ? "Says PASS" : "Says FAIL"})
                      </span>
                    </div>
                    <div className="rounded-lg border border-glass-border bg-void-950/75 px-3 py-2 text-xs">
                      <span className="block font-mono text-ink-muted">
                        Ancestor-Composited Oracle
                      </span>
                      <span className="font-mono font-semibold text-cyan-glow">
                        {result?.compositeRatio.toFixed(2)}:1 (
                        {result?.actualPassesAa ? "True PASS" : "True FAIL"})
                      </span>
                    </div>
                  </div>

                  <div className="space-y-1">
                    <label
                      htmlFor={selectId}
                      className="block text-xs font-medium text-ink-primary"
                    >
                      Real WCAG 2.2 AA Verdict (after ancestor compositing)
                    </label>
                    <select
                      id={selectId}
                      value={selected}
                      onChange={(event) => {
                        const val = event.target.value;
                        setContrastAnswers((prev) => ({
                          ...prev,
                          [item.id]:
                            val === "pass" || val === "fail" ? val : undefined,
                        }));
                      }}
                      className="min-h-11 w-full rounded-lg border border-glass-border bg-void-950/90 px-3 py-2 text-xs text-ink-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-glow"
                    >
                      <option value="">Select real AA verdict…</option>
                      <option value="pass">Passes WCAG 2.2 AA (&gt;= 4.5:1)</option>
                      <option value="fail">Fails WCAG 2.2 AA (&lt; 4.5:1)</option>
                    </select>
                  </div>

                  {result?.answered && (
                    <div
                      className={`mt-2.5 flex items-start gap-2 rounded-lg border px-3 py-2 text-xs ${
                        result.correct
                          ? "border-emerald-glow/45 bg-emerald-glow/10 text-emerald-glow"
                          : "border-rose-glow/45 bg-rose-glow/10 text-rose-glow"
                      }`}
                    >
                      {result.correct ? (
                        <CheckCircle2
                          className="mt-0.5 h-4 w-4 shrink-0"
                          aria-hidden="true"
                        />
                      ) : (
                        <XCircle
                          className="mt-0.5 h-4 w-4 shrink-0"
                          aria-hidden="true"
                        />
                      )}
                      <div>
                        <span className="font-semibold">
                          {result.correct ? "Correct: " : "Incorrect: "}
                        </span>
                        <span className="text-ink-secondary">
                          {result.isD1Defect
                            ? `D1 mismatch caught — naive checker reported ${item.naiveRatio.toFixed(2)}:1, but compositing over ${item.ancestorBgHex} yields ${result.compositeRatio.toFixed(2)}:1.`
                            : `Compositing over ${item.ancestorBgHex} yields ${result.compositeRatio.toFixed(2)}:1.`}
                        </span>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {activePanel === "triage" && (
          <div className="space-y-3" aria-label="Axe and walker triage drill">
            {lab.triageItems.map((item, idx) => {
              const result = evalResult.triageResults[idx];
              const selectId = `${lab.id}-triage-${item.id}`;
              const selected = triageAnswers[item.id] ?? "";

              return (
                <div
                  key={item.id}
                  data-testid={`a11y-lab-triage-${item.id}`}
                  className="rounded-xl border border-glass-border bg-void-900/60 p-3.5"
                >
                  <div className="mb-2.5 flex flex-wrap items-start justify-between gap-2">
                    <p className="text-xs font-medium leading-relaxed text-ink-primary sm:text-sm">
                      {item.finding}
                    </p>
                    <span className="shrink-0 rounded-full border border-glass-border bg-void-950/80 px-2.5 py-0.5 font-mono text-xs text-cyan-glow">
                      {item.source}
                    </span>
                  </div>

                  <div className="space-y-1">
                    <label
                      htmlFor={selectId}
                      className="block text-xs font-medium text-ink-primary"
                    >
                      Stage 4 Gate Triage Verdict
                    </label>
                    <select
                      id={selectId}
                      value={selected}
                      onChange={(event) => {
                        const val = event.target.value;
                        setTriageAnswers((prev) => ({
                          ...prev,
                          [item.id]:
                            val === "blocker" ||
                            val === "fix-next" ||
                            val === "needs-human"
                              ? val
                              : undefined,
                        }));
                      }}
                      className="min-h-11 w-full rounded-lg border border-glass-border bg-void-950/90 px-3 py-2 text-xs text-ink-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-glow"
                    >
                      <option value="">Select triage verdict…</option>
                      <option value="blocker">
                        Blocker — merge-blocking WCAG 2.2 AA failure
                      </option>
                      <option value="fix-next">
                        Fix Next — non-blocking / advisory polish
                      </option>
                      <option value="needs-human">
                        Needs Human — requires human judgment
                      </option>
                    </select>
                  </div>

                  {result?.answered && (
                    <div
                      className={`mt-2.5 flex items-start gap-2 rounded-lg border px-3 py-2 text-xs ${
                        result.correct
                          ? "border-emerald-glow/45 bg-emerald-glow/10 text-emerald-glow"
                          : "border-rose-glow/45 bg-rose-glow/10 text-rose-glow"
                      }`}
                    >
                      {result.correct ? (
                        <CheckCircle2
                          className="mt-0.5 h-4 w-4 shrink-0"
                          aria-hidden="true"
                        />
                      ) : (
                        <XCircle
                          className="mt-0.5 h-4 w-4 shrink-0"
                          aria-hidden="true"
                        />
                      )}
                      <div>
                        <span className="font-semibold">
                          {result.correct ? "Correct: " : "Incorrect: "}
                        </span>
                        <span className="text-ink-secondary">
                          {item.rationale}
                        </span>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-glass-border pt-3 text-xs">
        <span className="text-ink-secondary">
          Pass requires 100% across Tree vs Pixels, D1 Contrast Oracle, and
          Gate Triage.
        </span>
        <span
          data-testid="a11y-lab-complete"
          className={`inline-flex items-center gap-1.5 font-mono font-semibold ${
            evalResult.passed || isCompleted
              ? "text-emerald-glow"
              : "text-ink-muted"
          }`}
        >
          {evalResult.passed || isCompleted ? (
            <>
              <ShieldCheck className="h-4 w-4" aria-hidden="true" />
              All 3 panels verified · Progress saved
            </>
          ) : (
            "Verify all 3 panels to complete lab"
          )}
        </span>
      </div>
    </div>
  );
}

function NativeTriageLabView({
  lab,
  learningDepthMode,
  isCompleted,
  onMarkComplete,
}: {
  lab: NativeTriageLab;
  learningDepthMode: LearningDepthMode;
  isCompleted: boolean;
  onMarkComplete: (labId: string) => void;
}) {
  const [selections, setSelections] = useState<
    Record<string, NativeTriageVerdict | undefined>
  >({});
  const [policyConfig, setPolicyConfig] = useState<BaselinePolicyConfig>({
    target: "widely-available",
    maxFallbackLines: 20,
    allowPolyfills: false,
  });

  const evalResult = useMemo(
    () => evaluateNativeTriageLab(lab, selections, policyConfig),
    [lab, selections, policyConfig],
  );

  useEdgeTriggeredLabCompletion(evalResult.passed, lab.id, onMarkComplete);

  const handleReset = () => {
    setSelections({});
    setPolicyConfig({
      target: "widely-available",
      maxFallbackLines: 20,
      allowPolyfills: false,
    });
  };

  const isEli5 = learningDepthMode === "eli5";

  return (
    <div data-testid="native-triage-lab">
      <LabHeader
        lab={lab}
        learningDepthMode={learningDepthMode}
        isCompleted={isCompleted}
        passed={evalResult.passed}
        onReset={handleReset}
      />

      <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-glass-border bg-void-950/65 px-3.5 py-2.5">
        <p className="text-xs leading-relaxed text-ink-secondary">
          {isEli5
            ? "Sort each scanner match into Keep (real upgrade) or Drop (false alarm / needed fallback), then test how your Browser Support Policy treats new features."
            : "Triage legacy-scan findings against verifierRubric (keepWhen vs dropWhen) without gaming intentional fallbacks, then simulate your Baseline browser-support policy."}
        </p>
        <span
          data-testid="native-triage-score"
          className={`shrink-0 rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-semibold ${
            evalResult.passed
              ? "border-emerald-glow/45 bg-emerald-glow/12 text-emerald-glow"
              : "border-cyan-glow/35 bg-cyan-glow/10 text-cyan-glow"
          }`}
        >
          {evalResult.correctCount}/{evalResult.totalCases} triaged ·{" "}
          {evalResult.scorePercent}%
        </span>
      </div>

      <div className="space-y-3">
        {lab.cases.map((item) => {
          const result = evalResult.caseResults.find((r) => r.id === item.id);
          const selected = result?.selectedVerdict ?? null;

          return (
            <div
              key={item.id}
              data-testid={`native-triage-case-${item.id}`}
              className="rounded-xl border border-glass-border bg-void-950/65 p-3.5"
            >
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-md border border-cyan-glow/35 bg-cyan-glow/10 px-2 py-0.5 font-mono text-[11px] text-cyan-glow">
                    {item.ruleId}
                  </span>
                  <span className="font-mono text-xs text-ink-primary">
                    {item.file}:{item.line}
                  </span>
                </div>
                {result?.answered && (
                  <span
                    className={`inline-flex items-center gap-1 font-mono text-[11px] font-semibold ${
                      result.correct ? "text-emerald-glow" : "text-rose-glow"
                    }`}
                  >
                    {result.correct ? (
                      <>
                        <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                        Verified
                      </>
                    ) : (
                      <>
                        <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                        Re-check rubric
                      </>
                    )}
                  </span>
                )}
              </div>

              <pre
                tabIndex={0}
                aria-label={`Code snippet for ${item.file}:${item.line}`}
                className="mb-2 overflow-x-auto rounded-lg border border-glass-border bg-void-900/90 px-3 py-2 font-mono text-xs text-ink-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-glow"
              >
                <code>{item.snippet}</code>
              </pre>
              <p className="mb-3 text-xs text-ink-secondary">
                <strong className="text-ink-primary">Rubric hint:</strong>{" "}
                {item.rubricHint}
              </p>

              <div
                role="group"
                aria-label={`Keep or Drop verdict for ${item.file}:${item.line}`}
                className="flex flex-wrap gap-2"
              >
                {(["keep", "drop"] as const).map((verdict) => {
                  const active = selected === verdict;
                  return (
                    <button
                      key={verdict}
                      type="button"
                      data-testid={`native-triage-case-${item.id}-${verdict}`}
                      aria-pressed={active}
                      onClick={() =>
                        setSelections((prev) => ({
                          ...prev,
                          [item.id]: verdict,
                        }))
                      }
                      className={`min-h-[44px] rounded-lg border px-3.5 py-2 font-mono text-xs font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-glow ${
                        active
                          ? verdict === "keep"
                            ? "border-emerald-glow bg-emerald-glow/20 text-emerald-glow"
                            : "border-amber-glow bg-amber-glow/20 text-amber-glow"
                          : "border-glass-border bg-void-900/75 text-ink-secondary hover:border-cyan-glow/45 hover:text-ink-primary"
                      }`}
                    >
                      {verdict === "keep"
                        ? "Keep (Modernize)"
                        : "Drop (Keep Current / Fallback)"}
                    </button>
                  );
                })}
              </div>

              {result?.answered && (
                <p
                  className={`mt-2.5 text-xs leading-relaxed ${
                    result.correct ? "text-emerald-glow" : "text-amber-glow"
                  }`}
                >
                  {item.rationale}
                </p>
              )}
            </div>
          );
        })}
      </div>

      <div className="mt-5 rounded-xl border border-glass-border bg-void-950/65 p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h4 className="text-xs font-bold text-ink-primary">
            Browser Support Policy Simulator
          </h4>
          <span className="font-mono text-[11px] text-ink-muted">
            .agents/rules/browser-support.md
          </span>
        </div>

        <div className="mb-4 grid gap-3 sm:grid-cols-3">
          <label className="flex flex-col gap-1.5 text-xs text-ink-secondary">
            <span>Baseline Target</span>
            <select
              data-testid="native-policy-target"
              value={policyConfig.target}
              onChange={(e) =>
                setPolicyConfig((prev) => ({
                  ...prev,
                  target:
                    e.target.value === "newly-available"
                      ? "newly-available"
                      : "widely-available",
                }))
              }
              className="min-h-[44px] rounded-lg border border-glass-border bg-void-900 px-3 py-2 text-xs text-ink-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-glow"
            >
              <option value="widely-available">Baseline Widely available</option>
              <option value="newly-available">Baseline Newly available</option>
            </select>
          </label>

          <label className="flex flex-col gap-1.5 text-xs text-ink-secondary">
            <span>Max Fallback Lines ({policyConfig.maxFallbackLines})</span>
            <input
              data-testid="native-policy-fallback-lines"
              type="range"
              min={0}
              max={60}
              step={5}
              value={policyConfig.maxFallbackLines}
              onChange={(e) =>
                setPolicyConfig((prev) => ({
                  ...prev,
                  maxFallbackLines: Number(e.target.value),
                }))
              }
              className="min-h-[44px] accent-cyan-glow focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-glow"
            />
          </label>

          <label className="flex min-h-[44px] items-center gap-2.5 self-end rounded-lg border border-glass-border bg-void-900/75 px-3 py-2 text-xs text-ink-primary">
            <input
              data-testid="native-policy-allow-polyfills"
              type="checkbox"
              checked={policyConfig.allowPolyfills}
              onChange={(e) =>
                setPolicyConfig((prev) => ({
                  ...prev,
                  allowPolyfills: e.target.checked,
                }))
              }
              className="h-4 w-4 accent-cyan-glow"
            />
            <span>Allow external polyfills</span>
          </label>
        </div>

        <div className="space-y-2">
          {evalResult.policyResults.map((res) => (
            <div
              key={res.id}
              data-testid={`native-policy-result-${res.id}`}
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-glass-border bg-void-900/75 px-3 py-2 text-xs"
            >
              <div>
                <p className="font-semibold text-ink-primary">{res.feature}</p>
                <p className="text-ink-secondary">{res.reason}</p>
              </div>
              <span
                className={`rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-semibold ${
                  res.decision === "ship-native"
                    ? "border-emerald-glow/45 bg-emerald-glow/12 text-emerald-glow"
                    : res.decision === "ship-with-fallback"
                      ? "border-cyan-glow/45 bg-cyan-glow/12 text-cyan-glow"
                      : "border-rose-glow/45 bg-rose-glow/12 text-rose-glow"
                }`}
              >
                {res.decision}
              </span>
            </div>
          ))}
        </div>
      </div>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-glass-border pt-3 text-xs">
        <span className="text-ink-secondary">
          Pass requires 100% Keep/Drop triage accuracy across all findings.
        </span>
        <span
          data-testid="native-triage-complete"
          className={`inline-flex items-center gap-1.5 font-mono font-semibold ${
            evalResult.passed || isCompleted
              ? "text-emerald-glow"
              : "text-ink-muted"
          }`}
        >
          {evalResult.passed || isCompleted ? (
            <>
              <ShieldCheck className="h-4 w-4" aria-hidden="true" />
              Keep/Drop triage verified · Progress saved
            </>
          ) : (
            "Classify all findings to complete lab"
          )}
        </span>
      </div>
    </div>
  );
}

export function InteractiveMicroLab({
  lab,
  learningDepthMode,
  isCompleted,
  onMarkComplete,
  className = "",
}: InteractiveMicroLabProps) {
  return (
    <section
      data-testid="interactive-micro-lab"
      aria-label={lab.title}
      className={`glass-panel-elevated min-w-0 overflow-hidden rounded-2xl p-4 sm:p-6 ${className}`}
    >
      {lab.kind === "scenario-drill" && (
        <ScenarioDrillView
          lab={lab}
          learningDepthMode={learningDepthMode}
          isCompleted={isCompleted}
          onMarkComplete={onMarkComplete}
        />
      )}
      {lab.kind === "context-budget" && (
        <ContextBudgetView
          lab={lab}
          learningDepthMode={learningDepthMode}
          isCompleted={isCompleted}
          onMarkComplete={onMarkComplete}
        />
      )}
      {lab.kind === "loop-autonomy" && (
        <LoopAutonomyView
          lab={lab}
          learningDepthMode={learningDepthMode}
          isCompleted={isCompleted}
          onMarkComplete={onMarkComplete}
        />
      )}
      {lab.kind === "swarm-partition" && (
        <SwarmPartitionView
          lab={lab}
          learningDepthMode={learningDepthMode}
          isCompleted={isCompleted}
          onMarkComplete={onMarkComplete}
        />
      )}
      {lab.kind === "website-factory-lab" && (
        <WebsiteFactoryLabView
          lab={lab}
          learningDepthMode={learningDepthMode}
          isCompleted={isCompleted}
          onMarkComplete={onMarkComplete}
        />
      )}
      {lab.kind === "ci-budget-sarif" && (
        <CiBudgetSarifLabView
          lab={lab}
          learningDepthMode={learningDepthMode}
          isCompleted={isCompleted}
          onMarkComplete={onMarkComplete}
        />
      )}
      {lab.kind === "glass-contrast-lab" && (
        <GlassContrastLabView
          lab={lab}
          learningDepthMode={learningDepthMode}
          isCompleted={isCompleted}
          onMarkComplete={onMarkComplete}
        />
      )}
      {lab.kind === "image-brief-lab" && (
        <ImageBriefLabView
          lab={lab}
          learningDepthMode={learningDepthMode}
          isCompleted={isCompleted}
          onMarkComplete={onMarkComplete}
        />
      )}
      {lab.kind === "a11y-oracle-lab" && (
        <A11yOracleLabView
          lab={lab}
          learningDepthMode={learningDepthMode}
          isCompleted={isCompleted}
          onMarkComplete={onMarkComplete}
        />
      )}
      {lab.kind === "native-triage-lab" && (
        <NativeTriageLabView
          lab={lab}
          learningDepthMode={learningDepthMode}
          isCompleted={isCompleted}
          onMarkComplete={onMarkComplete}
        />
      )}
    </section>
  );
}
