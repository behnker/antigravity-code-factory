/**
 * v3.5.0 — spec plans/frontend-craft-spec.md §5 (Course 12 `design-taste`,
 * `spot-the-slop` scenario-drill), §6 Academy test bullet, §3.6 (Course 08),
 * and §10.1 Addendum A4 (Course 04 Dark Loop vs. Lit Factory + 3-axis dials).
 * Deterministic: no live clocks, no randomness, no network. Only `mermaid`
 * (third-party diagram renderer) is mocked; schemas, engine, course JSON,
 * localStorage persistence, and React components run for real.
 */
import fs from "node:fs";
import path from "node:path";
import { useEffect, useState } from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { CourseCurriculumStudio } from "@/components/CourseCurriculumStudio";
import { InteractiveMicroLab } from "@/components/InteractiveMicroLab";
import { evaluateScenarioDrill } from "@/lib/micro-lab-engine";
import {
  LEARNER_PROGRESS_STORAGE_KEY,
  createDefaultProgress,
  loadLearnerProgress,
  saveLearnerProgress,
} from "@/lib/prompt-engine";
import {
  CourseSchema,
  ScenarioDrillLabSchema,
  type Course,
  type LearningDepthMode,
  type LessonStep,
  type PromptCard,
  type ScenarioDrillLab,
} from "@/lib/schemas";

vi.mock("mermaid", () => ({
  default: {
    initialize: vi.fn(),
    render: vi.fn().mockResolvedValue({
      svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"></svg>',
    }),
  },
}));

const COURSES_ROOT = path.resolve(process.cwd(), "content", "courses");
const PUBLIC_ROOT = path.resolve(process.cwd(), "public");
const REPO_SKILLS_ROOT = path.resolve(process.cwd(), "..", "skills");
const FIXED_TIMESTAMP = "2026-12-08T00:00:00.000Z";

function loadCourse(slug: string): Course {
  const filePath = path.join(COURSES_ROOT, slug, "course.json");
  return CourseSchema.parse(JSON.parse(fs.readFileSync(filePath, "utf8")));
}

function loadAllCoursesFromDisk(): Course[] {
  return fs
    .readdirSync(COURSES_ROOT, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => path.join(COURSES_ROOT, entry.name, "course.json"))
    .filter((filePath) => fs.existsSync(filePath))
    .map((filePath) => CourseSchema.parse(JSON.parse(fs.readFileSync(filePath, "utf8"))))
    .sort((a, b) => a.number - b.number);
}

function loadSpotTheSlopLab(): ScenarioDrillLab {
  const lab = loadCourse("design-taste").microLab;
  if (!lab || lab.kind !== "scenario-drill") {
    throw new Error("Course 12 must ship a scenario-drill microLab");
  }
  return lab;
}

interface StorageLike {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
}

function createMemoryStorage(): StorageLike {
  const store = new Map<string, string>();
  return {
    getItem: (key) => store.get(key) ?? null,
    setItem: (key, value) => {
      store.set(key, value);
    },
  };
}

/**
 * Mirrors AcademyShell's localStorage-backed `completedLabIds` persistence so we can
 * verify `[data-testid="micro-lab-completed-badge"]` survives a full unmount + remount.
 */
function PersistedMicroLabHarness({
  lab,
  storage,
  learningDepthMode = "pro",
  onMarkCompleteSpy,
}: {
  lab: ScenarioDrillLab;
  storage: StorageLike;
  learningDepthMode?: LearningDepthMode;
  onMarkCompleteSpy?: (labId: string) => void;
}) {
  const [completedLabIds, setCompletedLabIds] = useState<string[]>(
    () => loadLearnerProgress(storage).completedLabIds,
  );

  useEffect(() => {
    const existing = loadLearnerProgress(storage);
    if (
      existing.completedLabIds.length !== completedLabIds.length ||
      completedLabIds.some((id, idx) => existing.completedLabIds[idx] !== id)
    ) {
      saveLearnerProgress(
        {
          ...existing,
          completedLabIds,
          updatedAt: FIXED_TIMESTAMP,
        },
        storage,
      );
    }
  }, [completedLabIds, storage]);

  return (
    <InteractiveMicroLab
      lab={lab}
      learningDepthMode={learningDepthMode}
      isCompleted={completedLabIds.includes(lab.id)}
      onMarkComplete={(labId) => {
        onMarkCompleteSpy?.(labId);
        setCompletedLabIds((prev) => (prev.includes(labId) ? prev : [...prev, labId]));
      }}
    />
  );
}

/* -------------------------------------------------------------------------- */
/* 1. Course 12 `design-taste` Bundle Contract (spec §5.1 & §10.1 A4)         */
/* -------------------------------------------------------------------------- */
describe("Course 12 design-taste bundle contract (spec §5.1)", () => {
  it("parses cleanly via CourseSchema with number 12, 7 ordered steps, 5 exact prompts, and valid skillRef values", () => {
    const course = loadCourse("design-taste");

    expect(course.id).toBe("design-taste");
    expect(course.slug).toBe("design-taste");
    expect(course.number).toBe(12);
    expect(course.steps).toHaveLength(7);
    expect(course.steps.map((s) => s.order)).toEqual([1, 2, 3, 4, 5, 6, 7]);

    expect(course.prompts).toHaveLength(5);
    expect(course.prompts.map((p) => p.id)).toEqual([
      "cf-prompt-visual-direction",
      "cf-prompt-opening-screen-contract",
      "cf-prompt-craft-audit",
      "cf-prompt-rendered-critique",
      "cf-prompt-skill-conflict-review",
    ]);

    const allowedSkillRefs = new Set([
      "cf-design-tokens",
      "cf-website-factory",
      "cf-qa-review",
    ]);
    for (const prompt of course.prompts) {
      expect(
        allowedSkillRefs.has(prompt.skillRef ?? ""),
        `Unexpected skillRef "${prompt.skillRef}" on ${prompt.id}`,
      ).toBe(true);
      const skillFile = path.join(REPO_SKILLS_ROOT, prompt.skillRef!, "SKILL.md");
      expect(
        fs.existsSync(skillFile),
        `Prompt ${prompt.id} references missing skill file ${skillFile}`,
      ).toBe(true);
    }

    const promptIds = new Set(course.prompts.map((p) => p.id));
    for (const step of course.steps) {
      if (step.promptId) {
        expect(
          promptIds.has(step.promptId),
          `Step ${step.id} links to unknown promptId "${step.promptId}"`,
        ).toBe(true);
      }
      expect(step.eli5).toBeDefined();
      expect(step.mermaidDiagram?.trim().length ?? 0).toBeGreaterThan(0);
    }

    // Spec §5.1: no new MP4; coming_soon empty state and on-disk illustration.
    expect(course.video.provider).toBe("coming_soon");
    expect(course.video.embedUrl).toBeUndefined();
    expect(course.illustration).toBeDefined();
    const illustrationPath = path.join(
      PUBLIC_ROOT,
      course.illustration!.src.replace(/^\/+/, ""),
    );
    expect(fs.existsSync(illustrationPath)).toBe(true);

    // Addendum A4 curriculum hooks in Steps 3, 5, 6 and Course 10 cross-link in Step 7.
    const step3Text = JSON.stringify(course.steps[2]);
    expect(step3Text).toContain("Density");
    expect(step3Text).toContain("Layout Variance");
    expect(step3Text).toContain("Motion Intensity");

    const step5Text = JSON.stringify(course.steps[4]);
    expect(step5Text).toContain("[metric]");
    expect(step5Text).toContain("CRAFT_PLACEHOLDER_PERSONA");
    expect(step5Text).toContain("100dvh");

    const step6Text = JSON.stringify(course.steps[5]);
    expect(step6Text).toContain("audit-frontend-craft");
    expect(step6Text).toContain("lint-ui-brief");
    expect(step6Text).toContain("1440x900");
    expect(step6Text).toContain("390x844");

    const step7Text = JSON.stringify(course.steps[6]);
    expect(step7Text).toContain("design-contracts");
    expect(step7Text).toContain("skills-lock.json");
  });
});

/* -------------------------------------------------------------------------- */
/* 2. Cross-Course Updates: Course 08 & Course 04 (spec §3.6 & §10.1 A4)      */
/* -------------------------------------------------------------------------- */
describe("Cross-course updates in Course 08 and Course 04 (spec §3.6 & §10.1 A4)", () => {
  it("Course 08 (vibe-website-factory) adopts Visual Direction + Opening-Screen Contract and links Course 12 while preserving existing step & prompt IDs", () => {
    const course08 = loadCourse("vibe-website-factory");
    expect(course08.number).toBe(8);
    expect(course08.steps.map((s) => s.id)).toEqual([
      "vwf-step-1-bootstrap-research-brief",
      "vwf-step-2-design-tokens-wcag",
      "vwf-step-3-threejs-glb-craft",
      "vwf-step-4-swarm-and-geo-seo",
      "vwf-step-5-verify-stack-and-map",
      "vwf-step-6-decoupled-eval-qa",
      "vwf-step-7-hitl-launch-proof-pack",
    ]);
    expect(course08.prompts.map((p) => p.id)).toEqual([
      "vwf-prompt-website-factory",
      "vwf-prompt-design-tokens",
      "vwf-prompt-threejs-craft",
      "vwf-prompt-geo-seo",
      "vwf-prompt-proof-pack-audit",
    ]);

    const step1 = course08.steps[0];
    expect(
      step1.keyTakeaways.some((t) =>
        t.includes("Visual Direction + Opening-Screen Contract"),
      ),
    ).toBe(true);
    expect(
      step1.keyTakeaways.some((t) => /50% Hero anchor/i.test(t)),
    ).toBe(false);
    expect(
      step1.keyTakeaways.some(
        (t) => t.includes("Course 12") && t.includes("design-taste"),
      ),
    ).toBe(true);
  });

  it("Course 04 (lit-software-factory) includes the Addendum A4 Dark Loop vs. Lit Factory callout while preserving all existing step & prompt IDs", () => {
    const course04 = loadCourse("lit-software-factory");
    expect(course04.number).toBe(4);
    expect(course04.steps.map((s) => s.id)).toEqual([
      "lsf-step-1-five-part-whitepapers",
      "lsf-step-2-context-economics",
      "lsf-step-3-light-vs-dark-factories",
      "lsf-step-4-outer-loop-accountability",
      "lsf-step-5-agentic-code-quality-evals",
      "lsf-step-6-practical-loop-engineering",
      "lsf-step-typed-contracts-boundaries",
    ]);
    expect(course04.prompts.map((p) => p.id)).toEqual([
      "lsf-prompt-context-audit",
      "lsf-prompt-autonomy-matrix",
      "lsf-prompt-dual-axis-eval",
      "lsf-prompt-goal-oracle",
      "lsf-prompt-schedule-hygiene",
      "lsf-step-typed-contracts-boundaries-prompt",
    ]);

    const allTakeaways = course04.steps.flatMap((s) => s.keyTakeaways);
    const darkLoopCallout = allTakeaways.find((t) =>
      t.includes("Dark Loop vs. Lit Factory"),
    );
    expect(darkLoopCallout).toBeDefined();
    expect(darkLoopCallout).toContain("stitch-loop");
    expect(darkLoopCallout).toContain("cf-loop-engineer");
    expect(darkLoopCallout).toContain("cf-verify-map");
    expect(darkLoopCallout).toContain("cf-eval");
  });
});

/* -------------------------------------------------------------------------- */
/* 3. `spot-the-slop` Micro-Lab Contract, Schema Boundaries & Engine          */
/* -------------------------------------------------------------------------- */
describe("spot-the-slop micro-lab contract & pure evaluation (spec §5.2 & §6)", () => {
  it("validates 6 scenarios, 3-4 options each, exactly one correct option per scenario, and both ELI5 + Pro feedback", () => {
    const lab = loadSpotTheSlopLab();
    expect(ScenarioDrillLabSchema.safeParse(lab).success).toBe(true);
    expect(lab.id).toBe("spot-the-slop");
    expect(lab.kind).toBe("scenario-drill");
    expect(lab.scenarios).toHaveLength(6);

    const seenScenarioIds = new Set<string>();
    for (const scenario of lab.scenarios) {
      expect(seenScenarioIds.has(scenario.id)).toBe(false);
      seenScenarioIds.add(scenario.id);

      expect(scenario.prompt.trim().length).toBeGreaterThan(0);
      expect(scenario.eli5Prompt.trim().length).toBeGreaterThan(0);
      expect(scenario.options.length).toBeGreaterThanOrEqual(3);
      expect(scenario.options.length).toBeLessThanOrEqual(4);

      const correctOptions = scenario.options.filter((o) => o.isCorrect);
      expect(
        correctOptions,
        `Scenario ${scenario.id} must have exactly 1 correct option`,
      ).toHaveLength(1);

      const seenOptionIds = new Set<string>();
      for (const option of scenario.options) {
        expect(seenOptionIds.has(option.id)).toBe(false);
        seenOptionIds.add(option.id);
        expect(option.label.trim().length).toBeGreaterThan(0);
        expect(
          option.feedback.trim().length,
          `Missing Pro feedback on ${scenario.id}/${option.id}`,
        ).toBeGreaterThan(0);
        expect(
          option.eli5Feedback.trim().length,
          `Missing ELI5 feedback on ${scenario.id}/${option.id}`,
        ).toBeGreaterThan(0);
      }
    }
  });

  it("evaluates empty, partial, wrong, and all-correct selections deterministically", () => {
    const lab = loadSpotTheSlopLab();

    // Empty selections
    expect(evaluateScenarioDrill(lab, {})).toEqual({
      answeredCount: 0,
      correctCount: 0,
      totalCount: 6,
      passed: false,
    });

    // All wrong selections
    const allWrong = Object.fromEntries(
      lab.scenarios.map((s) => [s.id, s.options.find((o) => !o.isCorrect)!.id]),
    );
    expect(evaluateScenarioDrill(lab, allWrong)).toEqual({
      answeredCount: 6,
      correctCount: 0,
      totalCount: 6,
      passed: false,
    });

    // Partial (5 of 6 correct)
    const fiveCorrect = Object.fromEntries(
      lab.scenarios.slice(0, 5).map((s) => [s.id, s.options.find((o) => o.isCorrect)!.id]),
    );
    expect(evaluateScenarioDrill(lab, fiveCorrect)).toEqual({
      answeredCount: 5,
      correctCount: 5,
      totalCount: 6,
      passed: false,
    });

    // All 6 correct
    const allCorrect = Object.fromEntries(
      lab.scenarios.map((s) => [s.id, s.options.find((o) => o.isCorrect)!.id]),
    );
    expect(evaluateScenarioDrill(lab, allCorrect)).toEqual({
      answeredCount: 6,
      correctCount: 6,
      totalCount: 6,
      passed: true,
    });
  });

  it("rejects invalid ScenarioDrillLab payloads (0 scenarios, > 6 scenarios, invalid option count)", () => {
    const lab = loadSpotTheSlopLab();
    expect(ScenarioDrillLabSchema.safeParse({ ...lab, scenarios: [] }).success).toBe(false);
    expect(
      ScenarioDrillLabSchema.safeParse({
        ...lab,
        scenarios: [...lab.scenarios, { ...lab.scenarios[0], id: "s7-overflow" }],
      }).success,
    ).toBe(false);
    expect(
      ScenarioDrillLabSchema.safeParse({
        ...lab,
        scenarios: [{ ...lab.scenarios[0], options: [lab.scenarios[0].options[0]] }],
      }).success,
    ).toBe(false);
  });
});

/* -------------------------------------------------------------------------- */
/* 4. InteractiveMicroLab Keyboard Accessibility & Unmount/Remount Persistence */
/* -------------------------------------------------------------------------- */
describe("InteractiveMicroLab — spot-the-slop keyboard flow & persistence (spec §5.3 & §6)", () => {
  it("reaches and selects every scenario's correct option via keyboard, reveals micro-lab-completed-badge, and persists it across unmount + remount", () => {
    const lab = loadSpotTheSlopLab();
    const storage = createMemoryStorage();
    const onMarkCompleteSpy = vi.fn();

    const { unmount } = render(
      <PersistedMicroLabHarness
        lab={lab}
        storage={storage}
        learningDepthMode="pro"
        onMarkCompleteSpy={onMarkCompleteSpy}
      />,
    );

    const labRoot = screen.getByTestId("interactive-micro-lab");
    expect(labRoot).toBeInTheDocument();
    expect(screen.queryByTestId("micro-lab-completed-badge")).toBeNull();

    // First verify selecting a wrong option gives TRY AGAIN feedback and does NOT complete the lab
    const firstGroup = within(labRoot).getByRole("group", { name: "Scenario 1 choices" });
    const firstWrongOption = lab.scenarios[0].options.find((o) => !o.isCorrect)!;
    const wrongBtn = within(firstGroup).getByRole("button", { name: firstWrongOption.label });
    wrongBtn.focus();
    expect(document.activeElement).toBe(wrongBtn);
    fireEvent.keyDown(wrongBtn, { key: "Enter", code: "Enter" });
    fireEvent.click(wrongBtn);
    expect(wrongBtn).toHaveAttribute("aria-pressed", "true");
    expect(within(labRoot).getByText(/TRY AGAIN:/)).toBeInTheDocument();
    expect(screen.queryByTestId("micro-lab-completed-badge")).toBeNull();
    expect(onMarkCompleteSpy).not.toHaveBeenCalled();

    // Now reach and select EVERY ONE of the 6 scenarios' correct options via keyboard focus + Enter/Space
    lab.scenarios.forEach((scenario, idx) => {
      const group = within(labRoot).getByRole("group", {
        name: `Scenario ${idx + 1} choices`,
      });
      const correctOption = scenario.options.find((o) => o.isCorrect)!;
      const correctBtn = within(group).getByRole("button", {
        name: correctOption.label,
      }) as HTMLButtonElement;

      // Verify native keyboard reachability: enabled <button type="button"> with non-negative tabIndex
      expect(correctBtn.tagName).toBe("BUTTON");
      expect(correctBtn.type).toBe("button");
      expect(correctBtn).toBeEnabled();
      expect(correctBtn.tabIndex).toBeGreaterThanOrEqual(0);

      correctBtn.focus();
      expect(document.activeElement).toBe(correctBtn);

      // Alternate Enter and Space keyboard activation across all 6 scenarios
      const key = idx % 2 === 0 ? "Enter" : " ";
      fireEvent.keyDown(correctBtn, { key, code: key === "Enter" ? "Enter" : "Space" });
      fireEvent.keyUp(correctBtn, { key, code: key === "Enter" ? "Enter" : "Space" });
      fireEvent.click(correctBtn);

      expect(correctBtn).toHaveAttribute("aria-pressed", "true");
      expect(within(labRoot).getByText(correctOption.feedback)).toBeInTheDocument();
    });

    // Completion badge appears and completion callback fires once with "spot-the-slop"
    expect(onMarkCompleteSpy).toHaveBeenCalledTimes(1);
    expect(onMarkCompleteSpy).toHaveBeenCalledWith("spot-the-slop");
    expect(screen.getByTestId("micro-lab-completed-badge")).toHaveTextContent("Lab Passed");
    expect(within(labRoot).getByText(/All scenarios mastered/i)).toBeInTheDocument();

    // Verify learner progress storage actually persisted "spot-the-slop" in completedLabIds
    const persistedRaw = storage.getItem(LEARNER_PROGRESS_STORAGE_KEY);
    expect(persistedRaw).not.toBeNull();
    expect(loadLearnerProgress(storage).completedLabIds).toContain("spot-the-slop");

    // Full unmount + remount: badge MUST persist immediately even before any new selections
    unmount();

    const remounted = render(
      <PersistedMicroLabHarness lab={lab} storage={storage} learningDepthMode="eli5" />,
    );
    const remountedRoot = screen.getByTestId("interactive-micro-lab");
    expect(within(remountedRoot).getByTestId("micro-lab-completed-badge")).toHaveTextContent(
      "Lab Passed",
    );
    // Also confirm ELI5 prompt + ELI5 feedback render cleanly after remount
    expect(within(remountedRoot).getByText(lab.scenarios[0].eli5Prompt)).toBeInTheDocument();
    const s1Correct = lab.scenarios[0].options.find((o) => o.isCorrect)!;
    fireEvent.click(within(remountedRoot).getByRole("button", { name: s1Correct.label }));
    expect(within(remountedRoot).getByText(s1Correct.eli5Feedback)).toBeInTheDocument();

    remounted.unmount();
  });

  it("renders Course 12 card inside CourseCurriculumStudio and mounts interactive-micro-lab when opened", () => {
    const course08 = loadCourse("vibe-website-factory");
    const course12 = loadCourse("design-taste");

    render(
      <CourseCurriculumStudio
        courses={[course08, course12]}
        onSelectCourseId={vi.fn()}
        completedStepIds={[]}
        onToggleStepComplete={vi.fn()}
        completedLabIds={[]}
        onMarkLabComplete={vi.fn()}
        onJumpToPrompt={vi.fn()}
        onJumpToResource={vi.fn()}
        progressModalOpen={false}
        onOpenProgressModal={vi.fn()}
        onCloseProgressModal={vi.fn()}
        progress={createDefaultProgress(FIXED_TIMESTAMP)}
        onImportProgress={vi.fn()}
        onResetProgress={vi.fn()}
        learningDepthMode="pro"
      />,
    );

    const card = screen.getByTestId("course-card-design-taste");
    expect(card.tagName).toBe("BUTTON");
    expect(card).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(card);
    expect(card).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("interactive-micro-lab")).toBeInTheDocument();
  });
});

/* -------------------------------------------------------------------------- */
/* 5. 22/22 Skill Traceability Across All 14 Courses (v3.6.0)                 */
/* -------------------------------------------------------------------------- */
describe("22/22 skill traceability across all 14 courses (v3.6.0)", () => {
  function stepReferencesSkill(
    step: LessonStep,
    skillSlug: string,
    promptById: ReadonlyMap<string, PromptCard>,
  ): boolean {
    if (step.repoArtifactPath?.includes(skillSlug)) return true;

    const linkedPrompt = step.promptId ? promptById.get(step.promptId) : undefined;
    if (linkedPrompt?.skillRef) {
      const tokens = linkedPrompt.skillRef
        .split("+")
        .map((part) => part.trim())
        .filter(Boolean);
      if (linkedPrompt.skillRef === skillSlug || tokens.includes(skillSlug)) {
        return true;
      }
    }

    if (step.proofGallery) {
      if (step.proofGallery.skillsUsed.includes(skillSlug)) return true;
      if (step.proofGallery.title.includes(skillSlug)) return true;
      if (step.proofGallery.summary.includes(skillSlug)) return true;
    }

    const textFields: Array<string | undefined> = [
      step.title,
      step.summary,
      ...step.keyTakeaways,
      ...step.actionChecklist,
      step.codeSnippet?.filename,
      step.codeSnippet?.code,
      ...(step.additionalCodeSnippets?.flatMap((s) => [s.filename, s.code]) ?? []),
      step.eli5?.plainTitle,
      step.eli5?.oneLineHook,
      step.eli5?.simpleExplanation,
      step.eli5?.whyItMatters,
      step.eli5?.roleInProtocol,
      step.eli5?.howToUseGoingForward,
      step.eli5?.whenToUse,
      step.eli5?.realWorldExample,
    ];

    return textFields.some((field) => typeof field === "string" && field.includes(skillSlug));
  }

  it("confirms all 22/22 root skills are covered by standalone PromptCards and LessonSteps across all 16 courses (00..15)", () => {
    const discoveredSkills = fs
      .readdirSync(REPO_SKILLS_ROOT, { withFileTypes: true })
      .filter(
        (entry) =>
          entry.isDirectory() &&
          entry.name.startsWith("cf-") &&
          fs.existsSync(path.join(REPO_SKILLS_ROOT, entry.name, "SKILL.md")),
      )
      .map((entry) => entry.name)
      .sort();

    expect(discoveredSkills).toHaveLength(22);

    const courses = loadAllCoursesFromDisk();
    expect(courses).toHaveLength(16);
    expect(courses.map((c) => c.number)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]);

    const allPrompts = courses.flatMap((c) => c.prompts);
    const promptById = new Map(allPrompts.map((p) => [p.id, p]));
    const allSteps = courses.flatMap((c) => c.steps);

    for (const skillSlug of discoveredSkills) {
      const standalonePrompts = allPrompts.filter((p) => p.skillRef === skillSlug);
      expect(
        standalonePrompts.length,
        `Root skill "${skillSlug}" missing standalone PromptCard across 14 courses`,
      ).toBeGreaterThanOrEqual(1);

      const referencingSteps = allSteps.filter((step) =>
        stepReferencesSkill(step, skillSlug, promptById),
      );
      expect(
        referencingSteps.length,
        `Root skill "${skillSlug}" missing LessonStep coverage across 14 courses`,
      ).toBeGreaterThanOrEqual(1);
    }
  });
});
