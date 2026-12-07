/**
 * v3.3.0 — spec plans/design-md-integration-spec.md §5 (Course 10 design-contracts,
 * glass-contrast-lab), §6 Academy test bullet, and §10 Addendum A6 (cross-course lessons).
 * Deterministic: no clocks, no randomness, no network. Only `mermaid` (third-party
 * renderer) is mocked; schemas, engine, course JSON and components run for real.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { CourseCurriculumStudio } from "@/components/CourseCurriculumStudio";
import { InteractiveMicroLab } from "@/components/InteractiveMicroLab";
import {
  compositeOver,
  evaluateGlassContrast,
  GLASS_SAMPLES_PER_SEGMENT,
  parseHexColor,
  relativeLuminance,
  sampleBackdrop,
} from "@/lib/micro-lab-engine";
import {
  createDefaultProgress,
  loadLearnerProgress,
  saveLearnerProgress,
} from "@/lib/prompt-engine";
import {
  CourseSchema,
  GlassContrastLabSchema,
  MicroLabSchema,
  type Course,
} from "@/lib/schemas";
import golden from "./fixtures/composite-golden.json";

vi.mock("mermaid", () => ({
  default: {
    initialize: vi.fn(),
    render: vi.fn().mockResolvedValue({
      svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"></svg>',
    }),
  },
}));

const COURSES_ROOT = path.resolve(process.cwd(), "content", "courses");
const TOL = golden.algorithm.tolerance;

function loadCourse(slug: string): Course {
  return CourseSchema.parse(
    JSON.parse(fs.readFileSync(path.join(COURSES_ROOT, slug, "course.json"), "utf8")),
  );
}

type GlassLab = Extract<NonNullable<Course["microLab"]>, { kind: "glass-contrast-lab" }>;

function loadGlassLab(): GlassLab {
  const lab = loadCourse("design-contracts").microLab;
  if (!lab || lab.kind !== "glass-contrast-lab") {
    throw new Error("Course 10 must ship a glass-contrast-lab microLab");
  }
  return lab;
}

/** Plain WCAG ratio from two luminances (independent oracle, no rounding). */
function ratioFromLum(a: number, b: number): number {
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

const VALID_LAB = {
  id: "glass-lab-fixture",
  kind: "glass-contrast-lab" as const,
  title: "Glass fixture",
  eli5Title: "Glass fixture (simple)",
  subtitle: "Fixture subtitle",
  eli5Subtitle: "Fixture subtitle (simple)",
  badgeLabel: "Glass",
  estimatedMinutes: 4,
  backdropStops: ["#1E3A8A", "#7E22CE", "#DB2777"],
  textOptions: [
    { id: "white", label: "White", hex: "#FFFFFF" },
    { id: "silver", label: "Silver", hex: "#E2E8F0" },
  ],
  fillOptions: [
    { id: "white", label: "White glass", hex: "#FFFFFF" },
    { id: "ink", label: "Ink glass", hex: "#0B1326" },
  ],
  alphaMin: 0.05,
  alphaMax: 0.6,
  alphaStep: 0.05,
  linterClaimRatio: 1,
  passThreshold: 4.5,
};

/* -------------------------------------------------------------------------- */
/* 1. GlassContrastLabSchema                                                   */
/* -------------------------------------------------------------------------- */
describe("GlassContrastLabSchema (spec §5.2)", () => {
  it("accepts a valid lab and applies defaults for omitted alpha/threshold fields", () => {
    expect(GlassContrastLabSchema.safeParse(VALID_LAB).success).toBe(true);
    expect(MicroLabSchema.safeParse(VALID_LAB).success).toBe(true);

    const { alphaMin, alphaMax, alphaStep, passThreshold, ...minimal } = VALID_LAB;
    void alphaMin;
    void alphaMax;
    void alphaStep;
    void passThreshold;
    const parsed = GlassContrastLabSchema.safeParse(minimal);
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.alphaMin).toBe(0.05);
      expect(parsed.data.alphaMax).toBe(0.6);
      expect(parsed.data.alphaStep).toBe(0.05);
      expect(parsed.data.passThreshold).toBe(4.5);
    }
  });

  it("accepts boundary sizes: 1 backdrop stop, 6 stops, 4 text/fill options", () => {
    expect(
      GlassContrastLabSchema.safeParse({ ...VALID_LAB, backdropStops: ["#000000"] }).success,
    ).toBe(true);
    expect(
      GlassContrastLabSchema.safeParse({
        ...VALID_LAB,
        backdropStops: Array.from({ length: 6 }, () => "#123456"),
      }).success,
    ).toBe(true);
    const four = [0, 1, 2, 3].map((i) => ({ id: `o-${i}`, label: `O${i}`, hex: "#ABCDEF" }));
    expect(
      GlassContrastLabSchema.safeParse({ ...VALID_LAB, textOptions: four, fillOptions: four })
        .success,
    ).toBe(true);
  });

  it.each([
    ["bad backdrop hex", { backdropStops: ["#GGGGGG"] }],
    ["non-hex backdrop string", { backdropStops: ["red"] }],
    ["bad text option hex", { textOptions: [{ id: "a", label: "A", hex: "#12" }, VALID_LAB.textOptions[1]] }],
    ["bad fill option hex", { fillOptions: [VALID_LAB.fillOptions[0], { id: "b", label: "B", hex: "blue" }] }],
    ["too few text options", { textOptions: [VALID_LAB.textOptions[0]] }],
    ["too few fill options", { fillOptions: [VALID_LAB.fillOptions[0]] }],
    ["too many fill options", { fillOptions: [0, 1, 2, 3, 4].map((i) => ({ id: `f-${i}`, label: "F", hex: "#000000" })) }],
    ["empty backdrop", { backdropStops: [] }],
    ["7 backdrop stops", { backdropStops: Array.from({ length: 7 }, () => "#000000") }],
    ["option id not a slug", { textOptions: [{ id: "Has Space", label: "A", hex: "#FFFFFF" }, VALID_LAB.textOptions[1]] }],
    ["empty option label", { textOptions: [{ id: "a", label: "", hex: "#FFFFFF" }, VALID_LAB.textOptions[1]] }],
    ["passThreshold below 3", { passThreshold: 2.9 }],
    ["passThreshold above 7", { passThreshold: 7.1 }],
    ["linterClaimRatio below 1", { linterClaimRatio: 0.5 }],
    ["linterClaimRatio above 21", { linterClaimRatio: 22 }],
    ["alphaMax above 1", { alphaMax: 1.2 }],
    ["alphaMin below 0", { alphaMin: -0.1 }],
    ["alphaStep below 0.01", { alphaStep: 0.001 }],
    ["alphaStep above 0.2", { alphaStep: 0.5 }],
    ["wrong kind", { kind: "website-factory-lab" }],
  ])("rejects %s", (_label, override) => {
    expect(GlassContrastLabSchema.safeParse({ ...VALID_LAB, ...override }).success).toBe(false);
  });

  it("rejects alphaMin >= alphaMax via the refine with the spec message on path alphaMin", () => {
    for (const bad of [
      { alphaMin: 0.6, alphaMax: 0.6 },
      { alphaMin: 0.7, alphaMax: 0.3 },
    ]) {
      const parsed = GlassContrastLabSchema.safeParse({ ...VALID_LAB, ...bad });
      expect(parsed.success).toBe(false);
      if (!parsed.success) {
        const issue = parsed.error.issues.find((i) => i.message === "alphaMin must be < alphaMax");
        expect(issue).toBeDefined();
        expect(issue!.path).toEqual(["alphaMin"]);
      }
    }
  });
});

/* -------------------------------------------------------------------------- */
/* 2. Engine golden vectors (shared JSON fixture with the Node bridge tests)   */
/* -------------------------------------------------------------------------- */
describe("evaluateGlassContrast golden vectors (spec §3.4 / §5.2 parity)", () => {
  const vectors = golden.vectors;

  it("fixture contract: 16 samples per segment, tolerance 0.005, >= 8 vectors", () => {
    expect(GLASS_SAMPLES_PER_SEGMENT).toBe(golden.algorithm.samplesPerSegment);
    expect(TOL).toBe(0.005);
    expect(vectors.length).toBeGreaterThanOrEqual(8);
  });

  it.each(vectors.map((v) => [v.id, v] as const))("matches golden vector %s", (_id, v) => {
    const result = evaluateGlassContrast({
      stops: golden.backdropStops,
      textHex: v.textHex,
      fillHex: v.fillHex,
      alpha: v.alpha,
      passThreshold: golden.algorithm.normalThreshold,
    });
    expect(Math.abs(result.minRatio - v.minRatio)).toBeLessThanOrEqual(TOL);
    expect(result.worstStopHex).toBe(v.worstBackdropHex);
    expect(result.pass).toBe(v.pass);
    expect(result.perStop).toHaveLength(golden.backdropStops.length);
  });

  it("per-stop ratios equal an independent composite + WCAG computation and are >= minRatio", () => {
    const v = vectors.find((x) => x.id === "white-on-white-0.20")!;
    const result = evaluateGlassContrast({
      stops: golden.backdropStops,
      textHex: v.textHex,
      fillHex: v.fillHex,
      alpha: v.alpha,
    });
    const text = parseHexColor(v.textHex)!;
    const fill = parseHexColor(v.fillHex)!;
    golden.backdropStops.forEach((stopHex, i) => {
      const expected = ratioFromLum(
        relativeLuminance(text),
        relativeLuminance(compositeOver(fill, v.alpha, parseHexColor(stopHex)!)),
      );
      expect(result.perStop[i].hex).toBe(stopHex.toLowerCase());
      expect(result.perStop[i].ratio).toBeCloseTo(expected, 10);
      expect(result.perStop[i].ratio).toBeGreaterThanOrEqual(result.minRatio - 1e-12);
    });
    // Worst stop for white text is the pink end (#DB2777) at exactly the golden minimum.
    expect(result.perStop[2].ratio).toBeCloseTo(v.minRatio, 3);
    // Display value used by the Course 10 golden path (§5.3).
    expect(result.minRatio.toFixed(2)).toBe("3.58");
  });

  it("defaults passThreshold to 4.5 and honours a custom large-text threshold", () => {
    const silver = vectors.find((x) => x.id === "silver-on-white-0.20")!; // 2.9022
    const base = {
      stops: golden.backdropStops,
      textHex: silver.textHex,
      fillHex: silver.fillHex,
      alpha: silver.alpha,
    };
    expect(evaluateGlassContrast(base).pass).toBe(false);
    const white = vectors.find((x) => x.id === "white-on-white-0.20")!; // 3.5778
    expect(
      evaluateGlassContrast({
        ...base,
        textHex: white.textHex,
        passThreshold: golden.algorithm.largeThreshold,
      }).pass,
    ).toBe(true);
  });

  it("compositeOver clamps alpha into [0, 1] and sampleBackdrop emits 16n+1 points", () => {
    const fill = { r: 255, g: 255, b: 255 };
    const back = { r: 0, g: 0, b: 0 };
    expect(compositeOver(fill, -1, back)).toEqual(back);
    expect(compositeOver(fill, 2, back)).toEqual(fill);
    expect(compositeOver(fill, 0.5, back)).toEqual({ r: 127.5, g: 127.5, b: 127.5 });

    const stops = golden.backdropStops.map((h) => parseHexColor(h)!);
    const samples = sampleBackdrop(stops);
    expect(samples).toHaveLength(GLASS_SAMPLES_PER_SEGMENT * 2 + 1);
    expect(samples[0]).toEqual(stops[0]);
    expect(samples[GLASS_SAMPLES_PER_SEGMENT]).toEqual(stops[1]);
    expect(samples[samples.length - 1]).toEqual(stops[2]);
    expect(sampleBackdrop([])).toEqual([]);
    expect(sampleBackdrop([stops[0]])).toEqual([stops[0]]);
    expect(sampleBackdrop(stops.slice(0, 2), 0)).toHaveLength(2); // n floors to >= 1
  });

  it("single-stop backdrop: perStop and minRatio coincide", () => {
    const r = evaluateGlassContrast({
      stops: ["#DB2777"],
      textHex: "#FFFFFF",
      fillHex: "#FFFFFF",
      alpha: 0.2,
    });
    expect(r.perStop).toHaveLength(1);
    expect(r.minRatio).toBeCloseTo(r.perStop[0].ratio, 12);
    expect(Math.abs(r.minRatio - 3.5778)).toBeLessThanOrEqual(TOL);
    expect(r.worstStopHex).toBe("#db2777");
  });

  it.each([
    ["bad text hex", { textHex: "white" }],
    ["bad fill hex", { fillHex: "#12345" }],
    ["no valid stops", { stops: ["nope", "#XYZXYZ"] }],
    ["empty stops", { stops: [] as string[] }],
    ["NaN alpha", { alpha: Number.NaN }],
    ["infinite alpha", { alpha: Number.POSITIVE_INFINITY }],
  ])("returns the safe FAIL sentinel for invalid input: %s", (_label, override) => {
    const r = evaluateGlassContrast({
      stops: golden.backdropStops,
      textHex: "#FFFFFF",
      fillHex: "#0B1326",
      alpha: 0.35,
      ...override,
    });
    expect(r).toEqual({ perStop: [], minRatio: 1, worstStopHex: "", pass: false });
  });

  it("skips invalid stops but still evaluates the valid ones", () => {
    const r = evaluateGlassContrast({
      stops: ["#zzzzzz", "#DB2777"],
      textHex: "#FFFFFF",
      fillHex: "#FFFFFF",
      alpha: 0.2,
    });
    expect(r.perStop.map((s) => s.hex)).toEqual(["#db2777"]);
  });
});

/* -------------------------------------------------------------------------- */
/* 3. GlassContrastLabView via the real Course 10 course.json                  */
/* -------------------------------------------------------------------------- */
describe("GlassContrastLabView (Course 10 golden happy path, spec §5.2/§5.3)", () => {
  function renderLab(opts: { isCompleted?: boolean; mode?: "eli5" | "pro" } = {}) {
    const lab = loadGlassLab();
    const onMarkComplete = vi.fn();
    const utils = render(
      <InteractiveMicroLab
        lab={lab}
        learningDepthMode={opts.mode ?? "pro"}
        isCompleted={opts.isCompleted ?? false}
        onMarkComplete={onMarkComplete}
      />,
    );
    return { lab, onMarkComplete, ...utils };
  }

  it("initial state: white on white @ 0.20 → 3.58 FAIL, linter 1.00:1, complete disabled", () => {
    const { lab, onMarkComplete } = renderLab();
    expect(screen.getByTestId("glass-lab-root")).toBeInTheDocument();

    const min = screen.getByTestId("glass-lab-min-ratio");
    expect(min).toHaveTextContent("Minimum contrast 3.58:1 · FAIL (needs 4.5:1)");
    expect(screen.getByTestId("glass-lab-linter-claim")).toHaveTextContent(
      "Linter says 1.00:1 vs. reality 3.58:1",
    );

    const slider = screen.getByTestId("glass-lab-alpha-slider") as HTMLInputElement;
    expect(slider.value).toBe("0.2");
    expect(slider).toHaveAttribute("aria-valuetext", "alpha 0.20, minimum contrast 3.58 to 1");
    expect(slider).toHaveAttribute("min", String(lab.alphaMin));
    expect(slider).toHaveAttribute("max", String(lab.alphaMax));
    expect(slider).toHaveAttribute("step", String(lab.alphaStep));
    // Native input with an associated <label>.
    expect(screen.getByLabelText(/Glass fill opacity/i)).toBe(slider);

    expect(
      (screen.getByTestId("glass-lab-text-option-white") as HTMLInputElement).checked,
    ).toBe(true);
    expect(
      (screen.getByTestId("glass-lab-fill-option-white") as HTMLInputElement).checked,
    ).toBe(true);

    const complete = screen.getByTestId("glass-lab-complete");
    expect(complete).toBeDisabled();
    fireEvent.click(complete);
    expect(onMarkComplete).not.toHaveBeenCalled();
  });

  it("aria-live region is polite and contains the min-ratio verdict", () => {
    renderLab();
    const min = screen.getByTestId("glass-lab-min-ratio");
    const live = min.closest('[aria-live="polite"]');
    expect(live).not.toBeNull();
    expect(live).toHaveTextContent("3.58:1 · FAIL");
  });

  it("swatches: one per backdrop stop with aria-labels carrying hex + ratio + pass/fail", () => {
    const { lab } = renderLab();
    const expected = evaluateGlassContrast({
      stops: lab.backdropStops,
      textHex: "#FFFFFF",
      fillHex: "#FFFFFF",
      alpha: 0.2,
    });
    lab.backdropStops.forEach((hex, index) => {
      const label = screen.getByTestId(`glass-lab-stop-${index}`).getAttribute("aria-label");
      const ratio = expected.perStop[index].ratio.toFixed(2);
      expect(label).toContain(hex.toUpperCase());
      expect(label).toContain(`contrast ${ratio} to 1`);
      expect(label).toMatch(/, (pass|fail)$/);
    });
    expect(screen.getByTestId("glass-lab-stop-2").getAttribute("aria-label")).toBe(
      "Backdrop stop 3 #DB2777: contrast 3.58 to 1, fail",
    );
    expect(screen.queryByTestId(`glass-lab-stop-${lab.backdropStops.length}`)).toBeNull();
  });

  it("keyboard path: select ink fill radio + alpha 0.35 → 8.13 PASS, live text & valuetext update, complete persists lab id", () => {
    const { lab, onMarkComplete } = renderLab();
    const inkRadio = screen.getByTestId("glass-lab-fill-option-ink") as HTMLInputElement;
    // Keyboard selection of a native radio dispatches click/change; the radio is label-associated.
    expect(screen.getByLabelText(/Ink glass/i)).toBe(inkRadio);
    inkRadio.focus();
    expect(document.activeElement).toBe(inkRadio);
    fireEvent.click(inkRadio);
    expect(inkRadio.checked).toBe(true);
    expect(
      (screen.getByTestId("glass-lab-fill-option-white") as HTMLInputElement).checked,
    ).toBe(false);

    const slider = screen.getByTestId("glass-lab-alpha-slider") as HTMLInputElement;
    slider.focus();
    fireEvent.change(slider, { target: { value: "0.35" } });

    const min = screen.getByTestId("glass-lab-min-ratio");
    expect(min).toHaveTextContent("Minimum contrast 8.13:1 · PASS (needs 4.5:1)");
    expect(min.closest('[aria-live="polite"]')).toHaveTextContent("8.13:1 · PASS");
    expect(slider).toHaveAttribute("aria-valuetext", "alpha 0.35, minimum contrast 8.13 to 1");
    expect(screen.getByTestId("glass-lab-linter-claim")).toHaveTextContent(
      "Linter says 1.00:1 vs. reality 8.13:1",
    );

    const complete = screen.getByTestId("glass-lab-complete");
    expect(complete).toBeEnabled();
    fireEvent.click(complete);
    expect(onMarkComplete).toHaveBeenCalledTimes(1);
    expect(onMarkComplete).toHaveBeenCalledWith("design-contracts-glass-lab");
    expect(lab.id).toBe("design-contracts-glass-lab");
  });

  it("PASS below alpha 0.1 does not enable completion (spec §5.2 alpha ≥ 0.1 rule)", () => {
    renderLab();
    fireEvent.click(screen.getByTestId("glass-lab-fill-option-ink"));
    const slider = screen.getByTestId("glass-lab-alpha-slider");
    fireEvent.change(slider, { target: { value: "0.05" } });
    const r = evaluateGlassContrast({
      stops: loadGlassLab().backdropStops,
      textHex: "#FFFFFF",
      fillHex: "#0B1326",
      alpha: 0.05,
    });
    expect(r.pass).toBe(true); // the gradient alone already passes with white text
    expect(screen.getByTestId("glass-lab-min-ratio")).toHaveTextContent("PASS");
    expect(screen.getByTestId("glass-lab-complete")).toBeDisabled();

    fireEvent.change(slider, { target: { value: "0.1" } });
    expect(screen.getByTestId("glass-lab-complete")).toBeEnabled();
  });

  it("slider values outside [alphaMin, alphaMax] are clamped", () => {
    renderLab();
    const slider = screen.getByTestId("glass-lab-alpha-slider");
    fireEvent.change(slider, { target: { value: "0.95" } });
    expect(slider.getAttribute("aria-valuetext")).toMatch(/^alpha 0\.60, /);
  });

  it("text radio switch (silver) changes the result and Reset restores the initial state", () => {
    renderLab({ mode: "eli5" });
    fireEvent.click(screen.getByTestId("glass-lab-text-option-silver"));
    expect(screen.getByTestId("glass-lab-min-ratio")).toHaveTextContent("2.90:1 · FAIL");
    fireEvent.click(screen.getByRole("button", { name: /Reset Lab/i }));
    expect(screen.getByTestId("glass-lab-min-ratio")).toHaveTextContent("3.58:1 · FAIL");
    expect(
      (screen.getByTestId("glass-lab-text-option-white") as HTMLInputElement).checked,
    ).toBe(true);
  });

  it("renders 'Lab completed' label when already completed", () => {
    renderLab({ isCompleted: true });
    expect(screen.getByTestId("glass-lab-complete")).toHaveTextContent("Lab completed");
  });
});

/* -------------------------------------------------------------------------- */
/* 4. Course 10 bundle contract                                                */
/* -------------------------------------------------------------------------- */
describe("Course 10 design-contracts bundle (spec §5.1)", () => {
  it("parses with CourseSchema and has number 10, 7 ordered steps, 6 spec prompt IDs", () => {
    const course = loadCourse("design-contracts");
    expect(course.slug).toBe("design-contracts");
    expect(course.number).toBe(10);
    expect(course.level).toBe("intermediate");
    expect(course.estimatedMinutes).toBe(55);
    expect(course.steps).toHaveLength(7);
    expect(course.steps.map((s) => s.order)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(course.prompts.map((p) => p.id)).toEqual([
      "dc-prompt-author-design-md",
      "dc-prompt-bridge-and-gate",
      "dc-prompt-tokenize-prose",
      "dc-prompt-design-diff-review",
      "dc-prompt-agent-dx-score",
      "dc-prompt-extract-design-md",
    ]);
    for (const p of course.prompts) {
      expect(["cf-design-tokens", "cf-design-extract", "cf-qa-review", "cf-eval"]).toContain(p.skillRef);
    }
    const promptIds = new Set(course.prompts.map((p) => p.id));
    for (const step of course.steps) {
      if (step.promptId) expect(promptIds.has(step.promptId)).toBe(true);
    }
    // Spec §5.1 "no video": the existing VideoStage coming_soon empty state applies.
    expect(course.video.provider).toBe("coming_soon");
    expect(course.microLab?.kind).toBe("glass-contrast-lab");
  });

  it("vibe-website-factory step 2 cross-links Course 10 via one keyTakeaway", () => {
    const vwf = loadCourse("vibe-website-factory");
    const step2 = vwf.steps.find((s) => s.order === 2)!;
    expect(step2.keyTakeaways.filter((t) => t.includes("design-contracts"))).toHaveLength(1);
  });
});

/* -------------------------------------------------------------------------- */
/* 5. Addendum A6 — append-only cross-course lessons                           */
/* -------------------------------------------------------------------------- */
describe("Addendum A6 cross-course lessons (spec §10)", () => {
  // Baseline step IDs (v3.2.0 HEAD) that must be preserved in order.
  const A6 = [
    {
      slug: "harness-mastery",
      stepId: "hm-step-agent-dx-cli-scoring",
      skillRef: "cf-eval",
      baselineSteps: [
        "hm-step-1-harness-vs-model",
        "hm-step-2-head-to-head",
        "hm-step-3-critical-audit",
        "hm-step-4-plugging-four-gaps",
        "hm-step-5-exceeding-claude-code",
        "hm-step-6-context-economics",
      ],
    },
    {
      slug: "code-factory-sdlc",
      stepId: "sdlc-step-catch-gamed-test",
      skillRef: "cf-eval",
      baselineSteps: [
        "cf-stage-1-research",
        "cf-stage-2-spec",
        "cf-stage-3-architecture",
        "cf-stage-4-build",
        "cf-stage-5-test",
        "cf-stage-6-deploy",
        "cf-stage-7-feedback",
        "cf-stage-8-optimise",
        "cf-stage-9-feature-map-boundaries",
        "cf-stage-10-core-hooks",
        "cf-stage-11-phase2-automation",
      ],
    },
    {
      slug: "lit-software-factory",
      stepId: "lsf-step-typed-contracts-boundaries",
      skillRef: "cf-implement",
      baselineSteps: [
        "lsf-step-1-five-part-whitepapers",
        "lsf-step-2-context-economics",
        "lsf-step-3-light-vs-dark-factories",
        "lsf-step-4-outer-loop-accountability",
        "lsf-step-5-agentic-code-quality-evals",
        "lsf-step-6-practical-loop-engineering",
      ],
    },
    {
      slug: "pro-setup-playbook",
      stepId: "psp-step-skill-supply-chain",
      skillRef: "cf-bootstrap",
      baselineSteps: [
        "ps-step-1",
        "ps-step-2",
        "ps-step-3",
        "ps-step-4",
        "ps-step-5",
        "ps-step-6",
        "ps-step-7",
        "ps-step-8",
      ],
    },
  ] as const;

  it.each(A6.map((a) => [a.slug, a] as const))(
    "%s appends its A6 step + prompt without disturbing existing steps",
    (_slug, a) => {
      const course = loadCourse(a.slug);
      const ids = course.steps.map((s) => s.id);
      // Existing steps unchanged in ID and order.
      expect(ids.slice(0, a.baselineSteps.length)).toEqual([...a.baselineSteps]);
      a.baselineSteps.forEach((id, i) => {
        expect(course.steps[i].id).toBe(id);
        expect(course.steps[i].order).toBe(i + 1);
      });
      // Appended step is last, order == previous max + 1.
      const prevMax = Math.max(...course.steps.slice(0, -1).map((s) => s.order));
      const newStep = course.steps[course.steps.length - 1];
      expect(newStep.id).toBe(a.stepId);
      expect(newStep.order).toBe(prevMax + 1);
      expect(course.steps).toHaveLength(a.baselineSteps.length + 1);
      // Prompt `<id>-prompt` exists with the expected skillRef and is linked from the step.
      const prompt = course.prompts.find((p) => p.id === `${a.stepId}-prompt`);
      expect(prompt).toBeDefined();
      expect(prompt!.skillRef).toBe(a.skillRef);
      expect(newStep.promptId).toBe(`${a.stepId}-prompt`);
      expect(course.prompts[course.prompts.length - 1].id).toBe(`${a.stepId}-prompt`);
    },
  );
});

/* -------------------------------------------------------------------------- */
/* 6. CourseCurriculumStudio course-card testid + completion persistence       */
/* -------------------------------------------------------------------------- */
describe("CourseCurriculumStudio Course 10 card & lab persistence (spec §5.3)", () => {
  it("renders course-card-design-contracts, opens Course 10, completes the lab, and the id round-trips through learner progress storage", () => {
    const courses = [loadCourse("vibe-website-factory"), loadCourse("design-contracts")];
    const onMarkLabComplete = vi.fn();
    const onSelectCourseId = vi.fn();
    render(
      <CourseCurriculumStudio
        courses={courses}
        onSelectCourseId={onSelectCourseId}
        completedStepIds={[]}
        onToggleStepComplete={vi.fn()}
        completedLabIds={[]}
        onMarkLabComplete={onMarkLabComplete}
        onJumpToPrompt={vi.fn()}
        onJumpToResource={vi.fn()}
        progressModalOpen={false}
        onOpenProgressModal={vi.fn()}
        onCloseProgressModal={vi.fn()}
        progress={createDefaultProgress("2026-12-06T00:00:00.000Z")}
        onImportProgress={vi.fn()}
        onResetProgress={vi.fn()}
        learningDepthMode="pro"
      />,
    );

    const card = screen.getByTestId("course-card-design-contracts");
    expect(card.tagName).toBe("BUTTON");
    expect(card).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByTestId("course-card-vibe-website-factory")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    fireEvent.click(card);
    expect(card).toHaveAttribute("aria-pressed", "true");

    const root = screen.getByTestId("glass-lab-root");
    fireEvent.click(within(root).getByTestId("glass-lab-fill-option-ink"));
    fireEvent.change(within(root).getByTestId("glass-lab-alpha-slider"), {
      target: { value: "0.35" },
    });
    fireEvent.click(within(root).getByTestId("glass-lab-complete"));
    expect(onMarkLabComplete).toHaveBeenCalledWith("design-contracts-glass-lab");

    // Persist through the same mechanism AcademyShell uses (saveLearnerProgress/loadLearnerProgress).
    const store = new Map<string, string>();
    const storage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
    };
    const base = createDefaultProgress("2026-12-06T00:00:00.000Z");
    saveLearnerProgress(
      { ...base, completedLabIds: [onMarkLabComplete.mock.calls[0][0] as string] },
      storage,
    );
    expect(loadLearnerProgress(storage).completedLabIds).toEqual(["design-contracts-glass-lab"]);
  });
});

/* -------------------------------------------------------------------------- */
/* 7. Taught CLI invocations in Course 10 parse cleanly (QA B1 guard)         */
/* -------------------------------------------------------------------------- */
describe("Course 10 taught CLI invocations (QA B1 regression guard)", () => {
  it("parses every design-tokens script command in Course 10 without CONFIG_ERROR", () => {
    const repoRoot = path.resolve(process.cwd(), "..");
    const course = loadCourse("design-contracts");
    const texts: string[] = [];
    for (const step of course.steps) {
      if (step.codeSnippet?.language === "bash") texts.push(step.codeSnippet.code);
      for (const item of step.actionChecklist) {
        for (const m of item.matchAll(/`([^`]+)`/g)) texts.push(m[1]);
      }
    }
    for (const prompt of course.prompts) {
      for (const m of prompt.template.matchAll(/`([^`]+)`/g)) texts.push(m[1]);
    }

    const cmdRe =
      /(?:node\s+skills\/cf-design-tokens\/scripts\/)?(generate-tokens\.mjs|validate-tokens\.mjs|design-bridge\.mjs|designmd-adapter\.mjs)\s+([^\n`"')#]+)/g;
    const invocations: Array<{ script: string; argv: string[] }> = [];
    for (const text of texts) {
      for (const m of text.matchAll(cmdRe)) {
        const script = m[1];
        const rawArgs = m[2]
          .replace(/\{\{design_file\}\}/g, "DESIGN.md")
          .replace(/\{\{base_ref\}\}/g, "origin/main")
          .replace(/<old>/g, "old.md")
          .replace(/<new>/g, "new.md")
          .trim();
        invocations.push({ script, argv: rawArgs.split(/\s+/).filter(Boolean) });
      }
    }
    expect(invocations.length).toBeGreaterThanOrEqual(11);

    const runner = `
      import path from "node:path";
      import { pathToFileURL } from "node:url";
      const root = process.env.CF_REPO_ROOT;
      const items = JSON.parse(process.env.CF_INVOCATIONS);
      const cache = new Map();
      for (const { script, argv } of items) {
        if (!cache.has(script)) {
          cache.set(script, await import(pathToFileURL(path.join(root, "skills/cf-design-tokens/scripts", script)).href));
        }
        cache.get(script).parseArgs(argv);
      }
    `;
    const res = spawnSync(process.execPath, ["--input-type=module", "-e", runner], {
      encoding: "utf8",
      env: {
        ...process.env,
        CF_REPO_ROOT: repoRoot,
        CF_INVOCATIONS: JSON.stringify(invocations),
      },
    });
    expect(res.status, res.stderr).toBe(0);
  });
});
