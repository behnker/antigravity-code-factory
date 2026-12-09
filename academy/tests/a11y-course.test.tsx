/**
 * v3.6.0 — spec plans/a11y-runtime-gate-spec.md §5.2 & §6 (Course 13
 * `accessible-by-default`, `a11y-oracle-lab`, D1 contrast parity, WCAG 2.2 AA
 * UI contract, and 22/22 skill traceability across all 14 courses 00–13).
 *
 * Deterministic: no live clocks, no randomness, no network. Only `mermaid`
 * (third-party diagram renderer) is mocked; schemas, engine, course JSON,
 * localStorage persistence, a11y-checks.mjs, and React components run for real.
 */
import fs from "node:fs";
import path from "node:path";
import { useEffect, useState } from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { CourseCurriculumStudio } from "@/components/CourseCurriculumStudio";
import { InteractiveMicroLab } from "@/components/InteractiveMicroLab";
import {
  evaluateA11yOracleLab,
  type A11yOracleLab,
} from "@/lib/micro-lab-engine";
import {
  LEARNER_PROGRESS_STORAGE_KEY,
  createDefaultProgress,
  loadLearnerProgress,
  saveLearnerProgress,
} from "@/lib/prompt-engine";
import {
  A11yOracleLabSchema,
  CourseSchema,
  type Course,
  type LearningDepthMode,
  type LessonStep,
  type PromptCard,
} from "@/lib/schemas";
import {
  compositeOver,
  parseColor,
  relativeLuminance,
  // @ts-expect-error -- untyped .mjs skill script
} from "../../skills/cf-design-tokens/scripts/generate-tokens.mjs";
// @ts-expect-error -- untyped .mjs skill script
import { evaluateCompositeContrast } from "../../skills/cf-verify-map/scripts/a11y-checks.mjs";

vi.mock("mermaid", () => ({
  default: {
    initialize: vi.fn(),
    render: vi.fn().mockResolvedValue({
      svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"></svg>',
    }),
  },
}));

const COURSES_ROOT = path.resolve(process.cwd(), "content", "courses");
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

function loadA11yOracleLab(): A11yOracleLab {
  const lab = loadCourse("accessible-by-default").microLab;
  if (!lab || lab.kind !== "a11y-oracle-lab") {
    throw new Error("Course 13 must ship an a11y-oracle-lab microLab");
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

function PersistedA11yLabHarness({
  lab,
  storage,
  mode = "pro",
}: {
  lab: A11yOracleLab;
  storage: StorageLike;
  mode?: LearningDepthMode;
}) {
  const [completedIds, setCompletedIds] = useState<string[]>(
    () => loadLearnerProgress(storage).completedLabIds,
  );

  useEffect(() => {
    const current = loadLearnerProgress(storage);
    saveLearnerProgress(
      { ...current, completedLabIds: completedIds, updatedAt: FIXED_TIMESTAMP },
      storage,
    );
  }, [completedIds, storage]);

  const handleMarkComplete = (labId: string) => {
    setCompletedIds((prev) => (prev.includes(labId) ? prev : [...prev, labId]));
  };

  return (
    <InteractiveMicroLab
      lab={lab}
      learningDepthMode={mode}
      isCompleted={completedIds.includes(lab.id)}
      onMarkComplete={handleMarkComplete}
    />
  );
}

/* -------------------------------------------------------------------------- */
/* 1. A11yOracleLabSchema Validation (spec §5.2 & §6)                         */
/* -------------------------------------------------------------------------- */
describe("A11yOracleLabSchema validation (spec §5.2)", () => {
  it("parses Course 13's real a11y-oracle-lab bundle cleanly", () => {
    const lab = loadA11yOracleLab();
    const parsed = A11yOracleLabSchema.safeParse(lab);
    expect(parsed.success).toBe(true);
    expect(lab.id).toBe("accessible-by-default-a11y-lab");
    expect(lab.hidingCases.length).toBeGreaterThanOrEqual(3);
    expect(lab.contrastCases.length).toBeGreaterThanOrEqual(2);
    expect(lab.triageItems.length).toBeGreaterThanOrEqual(3);
  });

  it("rejects out-of-bounds arrays, malformed ids/hexes, and invalid enums", () => {
    const valid = loadA11yOracleLab();

    // Too few hidingCases (min 3)
    expect(
      A11yOracleLabSchema.safeParse({
        ...valid,
        hidingCases: valid.hidingCases.slice(0, 2),
      }).success,
    ).toBe(false);

    // Too many hidingCases (max 5)
    expect(
      A11yOracleLabSchema.safeParse({
        ...valid,
        hidingCases: [
          ...valid.hidingCases,
          { ...valid.hidingCases[0], id: "extra-1" },
          { ...valid.hidingCases[0], id: "extra-2" },
        ],
      }).success,
    ).toBe(false);

    // Too few contrastCases (min 2)
    expect(
      A11yOracleLabSchema.safeParse({
        ...valid,
        contrastCases: valid.contrastCases.slice(0, 1),
      }).success,
    ).toBe(false);

    // Invalid hex & out-of-range fillAlpha in contrastCases
    expect(
      A11yOracleLabSchema.safeParse({
        ...valid,
        contrastCases: [
          { ...valid.contrastCases[0], textHex: "white", fillAlpha: 1.5 },
          valid.contrastCases[1],
        ],
      }).success,
    ).toBe(false);

    // Invalid id regex (uppercase/spaces) and invalid triage enum
    expect(
      A11yOracleLabSchema.safeParse({
        ...valid,
        triageItems: [
          {
            ...valid.triageItems[0],
            id: "Invalid ID",
            expectedVerdict: "ignore",
          },
          ...valid.triageItems.slice(1),
        ],
      }).success,
    ).toBe(false);
  });
});

/* -------------------------------------------------------------------------- */
/* 2. evaluateA11yOracleLab & Parity with a11y-checks.mjs / generate-tokens   */
/* -------------------------------------------------------------------------- */
describe("evaluateA11yOracleLab & D1 contrast math parity (spec §5.2 & §6)", () => {
  it("matches generate-tokens.mjs and a11y-checks.mjs evaluateCompositeContrast on Course 13 contrastCases", () => {
    const lab = loadA11yOracleLab();
    const evalResult = evaluateA11yOracleLab(lab, {
      hidingAnswers: {},
      contrastAnswers: {},
      triageAnswers: {},
    });

    expect(evalResult.scorePercent).toBe(0);
    expect(evalResult.passed).toBe(false);

    for (const [idx, c] of lab.contrastCases.entries()) {
      const result = evalResult.contrastResults[idx];

      // Canonical generate-tokens.mjs math
      const fg = parseColor(c.textHex);
      const ancestor = parseColor(c.ancestorBgHex);
      const fill = parseColor(c.fillHex);
      const composited = compositeOver(
        { r: fill.r, g: fill.g, b: fill.b, a: c.fillAlpha },
        ancestor,
      );
      const lumFg = relativeLuminance(fg);
      const lumBg = relativeLuminance(composited);
      const expectedRatio = Number(
        ((Math.max(lumFg, lumBg) + 0.05) / (Math.min(lumFg, lumBg) + 0.05)).toFixed(2),
      );
      expect(result.compositeRatio).toBe(expectedRatio);

      // Canonical a11y-checks.mjs DOM-stack oracle parity
      const checkRes = evaluateCompositeContrast([
        {
          selector: `#${c.id}`,
          fgColor: c.textHex,
          elOpacity: 1,
          fontSize: 16,
          fontWeight: 400,
          stack: [
            { bgColor: c.elementBgCss, opacity: 1, bgImage: "none" },
            { bgColor: c.ancestorBgHex, opacity: 1, bgImage: "none" },
          ],
        },
      ]);

      expect(checkRes.needsReview).toHaveLength(0);
      if (result.actualPassesAa) {
        expect(checkRes.blocking).toHaveLength(0);
      } else {
        expect(checkRes.blocking).toHaveLength(1);
        expect(checkRes.blocking[0].detail).toContain(expectedRatio.toFixed(2));
      }
    }

    // Course 13 includes D1 defect case(s) where naiveRatio and compositeRatio disagree on AA pass
    expect(evalResult.contrastResults.some((r) => r.isD1Defect)).toBe(true);
  });

  it("grades empty, partial, wrong, and 100% correct answers deterministically", () => {
    const lab = loadA11yOracleLab();
    const hidingAnswers = Object.fromEntries(
      lab.hidingCases.map((c) => [
        c.id,
        { inAccessibilityTree: c.inAccessibilityTree, inTabOrder: c.inTabOrder },
      ]),
    );
    const baseline = evaluateA11yOracleLab(lab, {
      hidingAnswers: {},
      contrastAnswers: {},
      triageAnswers: {},
    });
    const contrastAnswers = Object.fromEntries(
      baseline.contrastResults.map((r) => [r.id, r.expectedDiagnosis]),
    );
    const triageAnswers = Object.fromEntries(
      lab.triageItems.map((t) => [t.id, t.expectedVerdict]),
    );

    // Partial: only hiding answered
    const partial = evaluateA11yOracleLab(lab, {
      hidingAnswers,
      contrastAnswers: {},
      triageAnswers: {},
    });
    expect(partial.hidingPassed).toBe(true);
    expect(partial.contrastPassed).toBe(false);
    expect(partial.passed).toBe(false);

    // Wrong triage item blocks overall pass
    const wrongTriage = evaluateA11yOracleLab(lab, {
      hidingAnswers,
      contrastAnswers,
      triageAnswers: {
        ...triageAnswers,
        [lab.triageItems[0].id]:
          lab.triageItems[0].expectedVerdict === "blocker" ? "fix-next" : "blocker",
      },
    });
    expect(wrongTriage.triagePassed).toBe(false);
    expect(wrongTriage.passed).toBe(false);

    // 100% correct
    const full = evaluateA11yOracleLab(lab, {
      hidingAnswers,
      contrastAnswers,
      triageAnswers,
    });
    expect(full.hidingPassed).toBe(true);
    expect(full.contrastPassed).toBe(true);
    expect(full.triagePassed).toBe(true);
    expect(full.scorePercent).toBe(100);
    expect(full.passed).toBe(true);
  });
});

/* -------------------------------------------------------------------------- */
/* 3. InteractiveMicroLab UI & WCAG 2.2 AA Contract (spec §5.2 & §6)          */
/* -------------------------------------------------------------------------- */
describe("InteractiveMicroLab a11y-oracle-lab UI & persistence (spec §5.2)", () => {
  it("uses role='group' + aria-pressed (not role='tablist'), updates aria-live score, and persists completion on 100%", () => {
    const lab = loadA11yOracleLab();
    const storage = createMemoryStorage();
    saveLearnerProgress(createDefaultProgress(FIXED_TIMESTAMP), storage);

    const { unmount } = render(
      <PersistedA11yLabHarness lab={lab} storage={storage} mode="pro" />,
    );

    const labRoot = screen.getByTestId("a11y-oracle-lab");
    const group = within(labRoot).getByRole("group", {
      name: /Accessibility Oracle Lab sections/i,
    });
    expect(within(labRoot).queryByRole("tablist")).toBeNull();

    const hidingBtn = within(group).getByTestId("a11y-lab-panel-btn-hiding");
    const contrastBtn = within(group).getByTestId("a11y-lab-panel-btn-contrast");
    const triageBtn = within(group).getByTestId("a11y-lab-panel-btn-triage");

    expect(hidingBtn).toHaveAttribute("aria-pressed", "true");
    expect(contrastBtn).toHaveAttribute("aria-pressed", "false");
    expect(triageBtn).toHaveAttribute("aria-pressed", "false");

    const scoreEl = screen.getByTestId("a11y-lab-score");
    expect(scoreEl).toHaveAttribute("aria-live", "polite");
    expect(scoreEl).toHaveTextContent(`0/${lab.hidingCases.length + lab.contrastCases.length + lab.triageItems.length}`);

    const completeEl = screen.getByTestId("a11y-lab-complete");
    expect(completeEl).toHaveTextContent(/Verify all 3 panels to complete lab/i);

    // 1. Answer all hiding cases
    for (const item of lab.hidingCases) {
      const card = screen.getByTestId(`a11y-lab-hiding-${item.id}`);
      const treeSelect = within(card).getByLabelText(/In Accessibility Tree\?/i);
      const tabSelect = within(card).getByLabelText(/In Keyboard Tab Order\?/i);
      fireEvent.change(treeSelect, { target: { value: String(item.inAccessibilityTree) } });
      fireEvent.change(tabSelect, { target: { value: String(item.inTabOrder) } });
    }

    // 2. Switch to D1 Contrast Oracle panel & answer all contrast cases
    fireEvent.click(contrastBtn);
    expect(contrastBtn).toHaveAttribute("aria-pressed", "true");
    expect(hidingBtn).toHaveAttribute("aria-pressed", "false");

    const expectedEval = evaluateA11yOracleLab(lab, {
      hidingAnswers: {},
      contrastAnswers: {},
      triageAnswers: {},
    });
    for (const [idx, item] of lab.contrastCases.entries()) {
      const card = screen.getByTestId(`a11y-lab-contrast-${item.id}`);
      const select = within(card).getByLabelText(/Real WCAG 2\.2 AA Verdict/i);
      fireEvent.change(select, {
        target: { value: expectedEval.contrastResults[idx].expectedDiagnosis },
      });
    }

    // 3. Switch to Gate Triage panel & answer all triage items
    fireEvent.click(triageBtn);
    expect(triageBtn).toHaveAttribute("aria-pressed", "true");

    for (const item of lab.triageItems) {
      const card = screen.getByTestId(`a11y-lab-triage-${item.id}`);
      const select = within(card).getByLabelText(/Stage 4 Gate Triage Verdict/i);
      fireEvent.change(select, { target: { value: item.expectedVerdict } });
    }

    // Score reaches 100%, completion indicator activates, and localStorage persists
    expect(screen.getByTestId("a11y-lab-score")).toHaveTextContent("(100%)");
    expect(screen.getByTestId("a11y-lab-complete")).toHaveTextContent(
      /All 3 panels verified · Progress saved/i,
    );
    expect(screen.getByTestId("micro-lab-completed-badge")).toBeInTheDocument();

    const persistedRaw = storage.getItem(LEARNER_PROGRESS_STORAGE_KEY);
    expect(persistedRaw).toBeTruthy();
    expect(JSON.parse(persistedRaw!).completedLabIds).toContain(lab.id);

    // Remount preserves completion badge
    unmount();
    render(<PersistedA11yLabHarness lab={lab} storage={storage} mode="pro" />);
    expect(screen.getByTestId("micro-lab-completed-badge")).toBeInTheDocument();
  });
});

/* -------------------------------------------------------------------------- */
/* 4. Course 13 Bundle, CourseCard & 22/22 Skill Traceability (14 Courses)    */
/* -------------------------------------------------------------------------- */
describe("Course 13 accessible-by-default & 22/22 skill traceability across all 14 courses", () => {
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

  it("validates Course 13 bundle, coming_soon video state, prompts, and CourseCard testid inside CourseCurriculumStudio", () => {
    const course00 = loadCourse("zero-to-one-foundations");
    const course13 = loadCourse("accessible-by-default");
    expect(course13.number).toBe(13);
    expect(course13.video.provider).toBe("coming_soon");
    expect(course13.microLab?.kind).toBe("a11y-oracle-lab");
    expect(course13.prompts.map((p) => p.skillRef)).toEqual(
      expect.arrayContaining(["cf-plan", "cf-verify-map", "cf-qa-review", "cf-eval"]),
    );

    render(
      <CourseCurriculumStudio
        courses={[course00, course13]}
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
    const card = screen.getByTestId("course-card-accessible-by-default");
    expect(card).toBeInTheDocument();
    fireEvent.click(card);
    expect(screen.getByTestId("a11y-oracle-lab")).toBeInTheDocument();
  });

  it("confirms all 22/22 root skills are covered across all 16 courses (00..15)", () => {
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
