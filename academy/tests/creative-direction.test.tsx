/**
 * v3.4.0 — spec plans/visual-assets-spec.md §5.1–§5.3 & §6.2 (Course 11
 * `creative-direction`, `image-brief-lab`, byte-parity with plugin rules/goldens,
 * and before/after pair rendering).
 * Deterministic: no clocks, no randomness, no network. Only `mermaid` (third-party
 * diagram renderer) is mocked; schemas, engine, course JSON, and components run for real.
 */
import fs from "node:fs";
import path from "node:path";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { CourseCurriculumStudio } from "@/components/CourseCurriculumStudio";
import { InteractiveMicroLab } from "@/components/InteractiveMicroLab";
import {
  evaluateImageBriefLab,
  lintBriefText,
  scoreAnatomy,
  scoreSignoff,
  type BriefLintRulesDoc,
} from "@/lib/micro-lab-engine";
import {
  createDefaultProgress,
  loadLearnerProgress,
  saveLearnerProgress,
} from "@/lib/prompt-engine";
import {
  BeforeAfterPairSchema,
  CourseSchema,
  ImageBriefLabSchema,
  MicroLabSchema,
  type Course,
  type ImageBriefLab,
} from "@/lib/schemas";
import golden from "./fixtures/brief-lint-golden.json";

vi.mock("mermaid", () => ({
  default: {
    initialize: vi.fn(),
    render: vi.fn().mockResolvedValue({
      svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"></svg>',
    }),
  },
}));

const ACADEMY_ROOT = process.cwd();
const REPO_ROOT = path.resolve(ACADEMY_ROOT, "..");
const COURSES_ROOT = path.resolve(ACADEMY_ROOT, "content", "courses");

function loadCourse(slug: string): Course {
  return CourseSchema.parse(
    JSON.parse(
      fs.readFileSync(path.join(COURSES_ROOT, slug, "course.json"), "utf8"),
    ),
  );
}

function loadImageBriefLab(): ImageBriefLab {
  const lab = loadCourse("creative-direction").microLab;
  if (!lab || lab.kind !== "image-brief-lab") {
    throw new Error("Course 11 must ship an image-brief-lab microLab");
  }
  return lab;
}

const VALID_IMAGE_BRIEF_LAB = {
  kind: "image-brief-lab" as const,
  id: "image-brief-lab-fixture",
  title: "Image Brief Lab Fixture",
  instructions: "Complete all three rounds to verify schema validation.",
  anatomy: {
    fragments: [
      { id: "frag-1", text: "a matte ceramic mug", slot: "subject" as const },
      { id: "frag-2", text: "catching soft morning light", slot: "action" as const },
      { id: "frag-3", text: "on a honed limestone desk", slot: "location" as const },
      { id: "frag-4", text: "three-quarter eye-level shot", slot: "composition" as const },
      { id: "frag-5", text: "editorial studio photography", slot: "style" as const },
    ],
  },
  rewrite: {
    seeds: [
      { id: "seed-1", text: "A busy street with no cars, 4k" },
    ],
  },
  signoff: {
    cases: [
      {
        id: "case-1",
        description: "Inline studio prop with no high-risk tags.",
        tags: [],
        expected: "lights-out" as const,
      },
      {
        id: "case-2",
        description: "Primary homepage hero banner.",
        tags: ["hero" as const],
        expected: "human-lit" as const,
      },
      {
        id: "case-3",
        description: "Localized Spanish event poster.",
        tags: ["localized-copy" as const],
        expected: "human-lit" as const,
      },
    ],
  },
};

/* -------------------------------------------------------------------------- */
/* 1. ImageBriefLabSchema & BeforeAfterPairSchema (spec §5.2)                 */
/* -------------------------------------------------------------------------- */
describe("ImageBriefLabSchema & BeforeAfterPairSchema (spec §5.2)", () => {
  it("accepts a minimal valid lab and Course 11's actual microLab via both ImageBriefLabSchema and MicroLabSchema", () => {
    expect(ImageBriefLabSchema.safeParse(VALID_IMAGE_BRIEF_LAB).success).toBe(true);
    expect(MicroLabSchema.safeParse(VALID_IMAGE_BRIEF_LAB).success).toBe(true);

    const courseLab = loadImageBriefLab();
    expect(ImageBriefLabSchema.safeParse(courseLab).success).toBe(true);
    expect(MicroLabSchema.safeParse(courseLab).success).toBe(true);
  });

  it.each([
    ["wrong kind", { kind: "glass-contrast-lab" }],
    ["non-slug id", { id: "Bad ID!" }],
    ["empty title", { title: "" }],
    ["title > 120 chars", { title: "a".repeat(121) }],
    ["empty instructions", { instructions: "" }],
    ["instructions > 600 chars", { instructions: "a".repeat(601) }],
    [
      "fewer than 5 anatomy fragments",
      {
        anatomy: {
          fragments: VALID_IMAGE_BRIEF_LAB.anatomy.fragments.slice(0, 4),
        },
      },
    ],
    [
      "more than 12 anatomy fragments",
      {
        anatomy: {
          fragments: Array.from({ length: 13 }, (_, idx) => ({
            id: `frag-${idx}`,
            text: "fragment text",
            slot: "subject" as const,
          })),
        },
      },
    ],
    [
      "invalid anatomy slot",
      {
        anatomy: {
          fragments: [
            { id: "frag-bad", text: "text", slot: "lighting" },
            ...VALID_IMAGE_BRIEF_LAB.anatomy.fragments.slice(1),
          ],
        },
      },
    ],
    ["zero rewrite seeds", { rewrite: { seeds: [] } }],
    [
      "more than 5 rewrite seeds",
      {
        rewrite: {
          seeds: Array.from({ length: 6 }, (_, idx) => ({
            id: `seed-${idx}`,
            text: "A busy street with no cars, 4k",
          })),
        },
      },
    ],
    [
      "fewer than 3 signoff cases",
      {
        signoff: {
          cases: VALID_IMAGE_BRIEF_LAB.signoff.cases.slice(0, 2),
        },
      },
    ],
    [
      "more than 8 signoff cases",
      {
        signoff: {
          cases: Array.from({ length: 9 }, (_, idx) => ({
            id: `case-${idx}`,
            description: "Inline prop",
            tags: [],
            expected: "lights-out" as const,
          })),
        },
      },
    ],
    [
      "unknown Human-Lit tag",
      {
        signoff: {
          cases: [
            {
              id: "case-bad-tag",
              description: "Unknown tag",
              tags: ["unknown-tag"],
              expected: "human-lit" as const,
            },
            ...VALID_IMAGE_BRIEF_LAB.signoff.cases.slice(1),
          ],
        },
      },
    ],
  ])("rejects %s", (_label, override) => {
    const parsed = ImageBriefLabSchema.safeParse({
      ...VALID_IMAGE_BRIEF_LAB,
      ...override,
    });
    expect(parsed.success).toBe(false);
  });

  it("enforces signoff .refine(): expected must be human-lit iff tags non-empty", () => {
    const taggedAsLightsOut = {
      ...VALID_IMAGE_BRIEF_LAB,
      signoff: {
        cases: [
          {
            id: "case-mismatch-1",
            description: "Homepage hero erroneously marked lights-out",
            tags: ["hero" as const],
            expected: "lights-out" as const,
          },
          ...VALID_IMAGE_BRIEF_LAB.signoff.cases.slice(1),
        ],
      },
    };
    const parsed1 = ImageBriefLabSchema.safeParse(taggedAsLightsOut);
    expect(parsed1.success).toBe(false);
    if (!parsed1.success) {
      expect(
        parsed1.error.issues.some(
          (i) => i.message === "expected must be human-lit iff tags non-empty",
        ),
      ).toBe(true);
    }

    const untaggedAsHumanLit = {
      ...VALID_IMAGE_BRIEF_LAB,
      signoff: {
        cases: [
          {
            id: "case-mismatch-2",
            description: "Untagged asset erroneously marked human-lit",
            tags: [],
            expected: "human-lit" as const,
          },
          ...VALID_IMAGE_BRIEF_LAB.signoff.cases.slice(1),
        ],
      },
    };
    const parsed2 = ImageBriefLabSchema.safeParse(untaggedAsHumanLit);
    expect(parsed2.success).toBe(false);
    if (!parsed2.success) {
      expect(
        parsed2.error.issues.some(
          (i) => i.message === "expected must be human-lit iff tags non-empty",
        ),
      ).toBe(true);
    }
  });

  it("validates BeforeAfterPairSchema allowlist and rejects external image URLs", () => {
    const validPair = {
      id: "edit-reroll",
      title: "Generate Baseline -> Edit",
      caption: "AI-generated with Nano Banana · C2PA + SynthID.",
      before: {
        src: "/media/creative-direction/pair-1-before.jpg",
        alt: "Before image",
        label: "Before",
        width: 1376,
        height: 768,
      },
      after: {
        src: "/media/creative-direction/pair-1-after.jpg",
        alt: "After image",
        label: "After",
        width: 1376,
        height: 768,
      },
    };
    expect(BeforeAfterPairSchema.safeParse(validPair).success).toBe(true);

    const externalUrlPair = {
      ...validPair,
      before: {
        ...validPair.before,
        src: "https://example.com/evil.jpg",
      },
    };
    expect(BeforeAfterPairSchema.safeParse(externalUrlPair).success).toBe(false);
  });
});

/* -------------------------------------------------------------------------- */
/* 2. Pure Engine Unit Tests & Golden Parity (spec §5.2 & §6.2)               */
/* -------------------------------------------------------------------------- */
describe("micro-lab-engine Image Brief Lab functions (spec §5.2 & §6.2)", () => {
  it("scoreAnatomy grades empty, partial, wrong, and complete fragment selections deterministically", () => {
    const lab = loadImageBriefLab();
    const fragments = lab.anatomy.fragments;

    expect(scoreAnatomy([], {})).toEqual({
      correct: 0,
      total: 0,
      passed: false,
      perFragment: [],
    });

    const emptyScore = scoreAnatomy(fragments, {});
    expect(emptyScore.correct).toBe(0);
    expect(emptyScore.total).toBe(fragments.length);
    expect(emptyScore.passed).toBe(false);

    const partialAnswers: Record<string, string> = {
      [fragments[0].id]: fragments[0].slot,
      [fragments[1].id]: "style", // deliberately wrong
    };
    const partialScore = scoreAnatomy(fragments, partialAnswers);
    expect(partialScore.correct).toBe(1);
    expect(partialScore.passed).toBe(false);
    expect(partialScore.perFragment[0].correct).toBe(true);
    expect(partialScore.perFragment[1].correct).toBe(false);

    const allCorrect = Object.fromEntries(
      fragments.map((frag) => [frag.id, frag.slot]),
    );
    const perfectScore = scoreAnatomy(fragments, allCorrect);
    expect(perfectScore.correct).toBe(fragments.length);
    expect(perfectScore.passed).toBe(true);
  });

  it("lintBriefText matches every freeTextCase in brief-lint-golden.json identically", () => {
    expect(lintBriefText("")).toEqual([]);
    expect(lintBriefText("   \n\t  ")).toEqual([]);

    for (const testCase of golden.freeTextCases) {
      const findings = lintBriefText(testCase.text);
      const actualCodes = findings.map((f) => f.code);
      const expectedSorted = [...testCase.expectedCodes].sort((a, b) =>
        a.localeCompare(b),
      );
      expect(actualCodes, `Mismatch on golden case "${testCase.id}"`).toEqual(
        expectedSorted,
      );
      for (const finding of findings) {
        expect(finding.message.length).toBeGreaterThan(0);
        expect(finding.fixHint.length).toBeGreaterThan(0);
      }
    }

    // Verify severity distinctions: UNQUOTED_ONIMAGE_TEXT is an error; style rules are warnings
    const unquoted = lintBriefText(
      "Design a vintage travel poster that reads IBIZA SUNRISE at the top.",
    );
    expect(unquoted).toHaveLength(1);
    expect(unquoted[0].code).toBe("UNQUOTED_ONIMAGE_TEXT");
    expect(unquoted[0].severity).toBe("error");

    const goldenSeed = lintBriefText("A busy street with no cars, 4k");
    expect(goldenSeed.map((f) => f.code)).toEqual([
      "NEGATIVE_FRAMING",
      "QUALITY_TAG_ONLY",
      "WEAK_LEAD_VERB",
    ]);
    expect(goldenSeed.every((f) => f.severity === "warning")).toBe(true);
  });

  it("lintBriefText handles custom rulesDoc defaults and runs in linear time on adversarial 10 KB input", () => {
    const minimalRules: BriefLintRulesDoc = {
      version: 1,
      leadVerbs: ["Photograph"],
      rules: [
        {
          id: "TAG_SOUP",
          severity: "warning",
          kind: "tag-soup",
          pattern: null,
          flags: "",
          message: "Tag soup detected.",
          fixHint: "Use full sentences.",
        },
      ],
    };
    // Exercises fallback defaults (minSegments=4, maxMeanWords=3)
    expect(
      lintBriefText("lamp, mug, stone, warm light", minimalRules).map(
        (f) => f.code,
      ),
    ).toEqual(["TAG_SOUP"]);
    expect(
      lintBriefText(
        "a matte ceramic mug beside a glass carafe on stone, catching soft directional sunlight from a tall studio window, composed at three-quarter eye level with negative space, styled with editorial photography",
        minimalRules,
      ),
    ).toEqual([]);

    // Verify non-alphabetic leading token also triggers WEAK_LEAD_VERB cleanly
    const digitLead = lintBriefText("4k studio tabletop");
    expect(digitLead.map((f) => f.code)).toEqual([
      "QUALITY_TAG_ONLY",
      "WEAK_LEAD_VERB",
    ]);

    // Adversarial 10 KB string completes well under 50 ms (spec §6.1)
    const adversarial = `Photograph ${"reads ".repeat(1700)}clean surface`;
    const start = performance.now();
    const res = lintBriefText(adversarial);
    const elapsedMs = performance.now() - start;
    expect(elapsedMs).toBeLessThan(50);
    expect(res.some((f) => f.code === "UNQUOTED_ONIMAGE_TEXT")).toBe(true);
  });

  it("scoreSignoff and evaluateImageBriefLab require all three rounds to pass", () => {
    const lab = loadImageBriefLab();

    expect(scoreSignoff([], {})).toEqual({
      correct: 0,
      total: 0,
      passed: false,
      perCase: [],
    });

    const anatomyAll = Object.fromEntries(
      lab.anatomy.fragments.map((f) => [f.id, f.slot]),
    );
    const signoffAll = Object.fromEntries(
      lab.signoff.cases.map((c) => [c.id, c.expected]),
    );
    const cleanPrompt =
      "Photograph an empty sunlit cobblestone street at dawn with warm shadows using a 35mm prime lens.";

    // Only anatomy + signoff passing, rewrite still empty
    const missingRewrite = evaluateImageBriefLab(lab, {
      anatomyAnswers: anatomyAll,
      rewriteText: "",
      signoffAnswers: signoffAll,
    });
    expect(missingRewrite.anatomy.passed).toBe(true);
    expect(missingRewrite.rewriteHasText).toBe(false);
    expect(missingRewrite.rewritePassed).toBe(false);
    expect(missingRewrite.signoff.passed).toBe(true);
    expect(missingRewrite.passed).toBe(false);

    // Rewrite has findings
    const flawedRewrite = evaluateImageBriefLab(lab, {
      anatomyAnswers: anatomyAll,
      rewriteText: "A busy street with no cars, 4k",
      signoffAnswers: signoffAll,
    });
    expect(flawedRewrite.rewriteHasText).toBe(true);
    expect(flawedRewrite.rewriteFindings.length).toBeGreaterThan(0);
    expect(flawedRewrite.rewritePassed).toBe(false);
    expect(flawedRewrite.passed).toBe(false);

    // All three rounds pass
    const allPassing = evaluateImageBriefLab(lab, {
      anatomyAnswers: anatomyAll,
      rewriteText: cleanPrompt,
      signoffAnswers: signoffAll,
    });
    expect(allPassing.anatomy.passed).toBe(true);
    expect(allPassing.rewritePassed).toBe(true);
    expect(allPassing.signoff.passed).toBe(true);
    expect(allPassing.passed).toBe(true);
  });
});

/* -------------------------------------------------------------------------- */
/* 3. Byte-for-Byte Rule & Golden Parity with Plugin (spec §5.2 & §6.2)       */
/* -------------------------------------------------------------------------- */
describe("Plugin <-> Academy byte-equality parity (spec §5.2 & §6.2)", () => {
  it("academy/src/data/brief-lint-rules.json is byte-for-byte identical to skills/cf-visual-assets/resources/brief-lint-rules.json", () => {
    const academyRulesPath = path.join(
      ACADEMY_ROOT,
      "src",
      "data",
      "brief-lint-rules.json",
    );
    const pluginRulesPath = path.join(
      REPO_ROOT,
      "skills",
      "cf-visual-assets",
      "resources",
      "brief-lint-rules.json",
    );
    const academyBytes = fs.readFileSync(academyRulesPath);
    const pluginBytes = fs.readFileSync(pluginRulesPath);
    expect(Buffer.compare(academyBytes, pluginBytes)).toBe(0);
  });

  it("academy/tests/fixtures/brief-lint-golden.json is byte-for-byte identical to skills/cf-visual-assets/scripts/fixtures/brief-lint-golden.json", () => {
    const academyGoldenPath = path.join(
      ACADEMY_ROOT,
      "tests",
      "fixtures",
      "brief-lint-golden.json",
    );
    const pluginGoldenPath = path.join(
      REPO_ROOT,
      "skills",
      "cf-visual-assets",
      "scripts",
      "fixtures",
      "brief-lint-golden.json",
    );
    const academyBytes = fs.readFileSync(academyGoldenPath);
    const pluginBytes = fs.readFileSync(pluginGoldenPath);
    expect(Buffer.compare(academyBytes, pluginBytes)).toBe(0);
  });
});

/* -------------------------------------------------------------------------- */
/* 4. Course 11 creative-direction Bundle Contract (spec §5.1)                */
/* -------------------------------------------------------------------------- */
describe("Course 11 creative-direction bundle contract (spec §5.1)", () => {
  it("parses cleanly with 7 ordered steps, 6 spec prompts, 3 before/after pairs, mp4 video, and image-brief-lab", () => {
    const course = loadCourse("creative-direction");
    expect(course.number).toBe(11);
    expect(course.slug).toBe("creative-direction");
    expect(course.level).toBe("all-levels");
    expect(course.estimatedMinutes).toBe(75);
    expect(course.threeScenePreset).toBe("harness-constellation");
    expect(course.accentTone).toBe("violet");
    expect(course.steps).toHaveLength(7);
    expect(course.steps.map((s) => s.order)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(course.prompts.map((p) => p.id)).toEqual([
      "nb-generate",
      "nb-reference-composite",
      "nb-edit-preserve",
      "nb-grounded",
      "nb-typographic-localize",
      "cf-visual-assets-ship",
    ]);
    for (const p of course.prompts) {
      expect(p.skillRef).toBe("cf-visual-assets");
    }

    const promptIds = new Set(course.prompts.map((p) => p.id));
    expect(course.steps[1].promptId).toBe("nb-generate");
    expect(course.steps[3].promptId).toBe("nb-edit-preserve");
    expect(course.steps[6].promptId).toBe("cf-visual-assets-ship");
    for (const step of course.steps) {
      expect(step.eli5).toBeDefined();
      if (step.promptId) {
        expect(promptIds.has(step.promptId)).toBe(true);
      }
    }

    // 3 committed before/after pairs in steps 1, 4, and 5
    expect(course.steps[0].beforeAfterPair?.id).toBe("edit-reroll");
    expect(course.steps[3].beforeAfterPair?.id).toBe("preserve-list");
    expect(course.steps[4].beforeAfterPair?.id).toBe("typo-localize");
    for (const idx of [0, 3, 4]) {
      const pair = course.steps[idx].beforeAfterPair!;
      expect(pair.caption).toContain("AI-generated with Nano Banana · C2PA + SynthID");
      expect(pair.before.width).toBeGreaterThan(0);
      expect(pair.before.height).toBeGreaterThan(0);
      expect(pair.after.width).toBeGreaterThan(0);
      expect(pair.after.height).toBeGreaterThan(0);
    }

    expect(course.video.provider).toBe("mp4");
    expect(course.video.embedUrl).toBe("/media/creative-direction-explainer.mp4");
    expect(course.video.posterSrc).toBe("/media/creative-direction/pair-1-after.jpg");
    expect(course.video.chapters).toHaveLength(4);
    expect(course.microLab?.kind).toBe("image-brief-lab");
  });
});

/* -------------------------------------------------------------------------- */
/* 5. InteractiveMicroLab (image-brief-lab) Keyboard & Persistence (spec §5.3)*/
/* -------------------------------------------------------------------------- */
describe("InteractiveMicroLab — image-brief-lab (spec §5.2, §5.3 & §6.2)", () => {
  it("supports keyboard tab navigation across all 3 rounds, live aria-live findings, zero-finding rewrite, sign-off completion, and persistence", () => {
    const lab = loadImageBriefLab();
    const onMarkComplete = vi.fn();

    const { rerender } = render(
      <InteractiveMicroLab
        lab={lab}
        learningDepthMode="pro"
        isCompleted={false}
        onMarkComplete={onMarkComplete}
      />,
    );

    const root = screen.getByTestId("image-brief-lab");
    const anatomyTab = within(root).getByTestId("image-brief-lab-tab-anatomy");
    const rewriteTab = within(root).getByTestId("image-brief-lab-tab-rewrite");
    const signoffTab = within(root).getByTestId("image-brief-lab-tab-signoff");
    const scoreBar = within(root).getByTestId("image-brief-lab-score");

    // Verify WAI-ARIA tablist contract
    expect(within(root).getByRole("tablist")).toBeInTheDocument();
    expect(anatomyTab).toHaveAttribute("aria-selected", "true");
    expect(anatomyTab).toHaveAttribute("tabIndex", "0");
    expect(rewriteTab).toHaveAttribute("aria-selected", "false");
    expect(rewriteTab).toHaveAttribute("tabIndex", "-1");
    expect(signoffTab).toHaveAttribute("aria-selected", "false");

    // Keyboard navigation check: ArrowRight -> rewrite, ArrowRight -> signoff, ArrowLeft -> rewrite, End -> signoff, Home -> anatomy
    anatomyTab.focus();
    fireEvent.keyDown(anatomyTab, { key: "ArrowRight" });
    expect(rewriteTab).toHaveAttribute("aria-selected", "true");
    expect(document.activeElement).toBe(rewriteTab);

    fireEvent.keyDown(rewriteTab, { key: "ArrowRight" });
    expect(signoffTab).toHaveAttribute("aria-selected", "true");
    expect(document.activeElement).toBe(signoffTab);

    fireEvent.keyDown(signoffTab, { key: "ArrowLeft" });
    expect(rewriteTab).toHaveAttribute("aria-selected", "true");
    expect(document.activeElement).toBe(rewriteTab);

    fireEvent.keyDown(rewriteTab, { key: "End" });
    expect(signoffTab).toHaveAttribute("aria-selected", "true");
    expect(document.activeElement).toBe(signoffTab);

    fireEvent.keyDown(signoffTab, { key: "Home" });
    expect(anatomyTab).toHaveAttribute("aria-selected", "true");
    expect(document.activeElement).toBe(anatomyTab);

    // Round 1: Prompt Anatomy — test wrong selection feedback then complete 5/5
    const firstSelect = within(root).getByTestId(
      `image-brief-lab-fragment-${lab.anatomy.fragments[0].id}`,
    );
    fireEvent.change(firstSelect, { target: { value: "style" } });
    expect(within(root).getByText("Try again")).toBeInTheDocument();

    for (const frag of lab.anatomy.fragments) {
      const select = within(root).getByTestId(
        `image-brief-lab-fragment-${frag.id}`,
      );
      select.focus();
      fireEvent.change(select, { target: { value: frag.slot } });
    }
    expect(scoreBar).toHaveTextContent(`Anatomy: ${lab.anatomy.fragments.length}/${lab.anatomy.fragments.length}`);
    expect(anatomyTab).toHaveTextContent("PASS");

    // Round 2: Navigate to Rewrite via keyboard ArrowRight
    anatomyTab.focus();
    fireEvent.keyDown(anatomyTab, { key: "ArrowRight" });
    expect(rewriteTab).toHaveAttribute("aria-selected", "true");

    const textarea = within(root).getByTestId("image-brief-lab-rewrite-input");
    const findingsRegion = within(root).getByTestId("image-brief-lab-findings");
    expect(findingsRegion).toHaveAttribute("aria-live", "polite");

    // Paste golden flawed seed "A busy street with no cars, 4k"
    textarea.focus();
    fireEvent.change(textarea, {
      target: { value: "A busy street with no cars, 4k" },
    });
    expect(textarea).toHaveAttribute("aria-invalid", "true");
    expect(findingsRegion).toHaveTextContent("NEGATIVE_FRAMING");
    expect(findingsRegion).toHaveTextContent("QUALITY_TAG_ONLY");
    expect(findingsRegion).toHaveTextContent("WEAK_LEAD_VERB");
    expect(findingsRegion).toHaveTextContent(/Fix hint:/i);
    expect(scoreBar).toHaveTextContent("3 finding(s)");

    // Clicking a seed button also loads its prompt (verify unquoted poster seed triggers error severity)
    const unquotedSeedBtn = within(root).getByRole("button", {
      name: /IBIZA SUNRISE/i,
    });
    fireEvent.click(unquotedSeedBtn);
    expect(findingsRegion).toHaveTextContent("UNQUOTED_ONIMAGE_TEXT");
    expect(findingsRegion).toHaveTextContent("error");

    // Rewrite to clean natural prose until zero findings
    fireEvent.change(textarea, {
      target: {
        value:
          "Photograph an empty sunlit cobblestone street at dawn with long warm shadows using a 35mm prime lens.",
      },
    });
    expect(textarea).toHaveAttribute("aria-invalid", "false");
    expect(findingsRegion).toHaveTextContent("0 findings — ready to compose!");
    expect(scoreBar).toHaveTextContent("PASS (0 findings)");
    expect(rewriteTab).toHaveTextContent("PASS");

    // Still not complete until Round 3 passes
    expect(onMarkComplete).not.toHaveBeenCalled();

    // Round 3: Navigate to Sign-off via keyboard ArrowRight
    rewriteTab.focus();
    fireEvent.keyDown(rewriteTab, { key: "ArrowRight" });
    expect(signoffTab).toHaveAttribute("aria-selected", "true");

    for (const item of lab.signoff.cases) {
      const fieldset = within(root).getByTestId(
        `image-brief-lab-signoff-${item.id}`,
      );
      const radioLabel =
        item.expected === "human-lit"
          ? /Human-Lit \(force_ask sign-off\)/i
          : /Lights-Out \(Auto gate\)/i;
      const radio = within(fieldset).getByLabelText(radioLabel);
      radio.focus();
      fireEvent.click(radio);
    }

    expect(scoreBar).toHaveTextContent(
      `Sign-off: ${lab.signoff.cases.length}/${lab.signoff.cases.length}`,
    );
    expect(scoreBar).toHaveTextContent("All 3 rounds passed · Progress saved");
    expect(signoffTab).toHaveTextContent("PASS");
    expect(onMarkComplete).toHaveBeenCalledTimes(1);
    expect(onMarkComplete).toHaveBeenCalledWith(lab.id);
    expect(
      within(root).getByTestId("micro-lab-completed-badge"),
    ).toHaveTextContent("Lab Passed");

    // Verify completion state persists through learner progress storage
    const store = new Map<string, string>();
    const storage = {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => {
        store.set(key, value);
      },
    };
    const initialProgress = createDefaultProgress("2026-12-08T00:00:00.000Z");
    saveLearnerProgress(
      {
        ...initialProgress,
        completedLabIds: [onMarkComplete.mock.calls[0][0] as string],
      },
      storage,
    );
    expect(loadLearnerProgress(storage).completedLabIds).toEqual([
      "creative-direction-brief-lab",
    ]);

    // Rerender in ELI5 mode with persisted isCompleted=true, then verify Reset Lab clears round state
    rerender(
      <InteractiveMicroLab
        lab={lab}
        learningDepthMode="eli5"
        isCompleted={true}
        onMarkComplete={onMarkComplete}
      />,
    );
    expect(
      within(root).getByText(/Pick Lights-Out when an asset has zero high-risk tags/i),
    ).toBeInTheDocument();

    fireEvent.click(within(root).getByRole("button", { name: /Reset Lab/i }));
    expect(anatomyTab).toHaveAttribute("aria-selected", "true");
    expect(scoreBar).toHaveTextContent(`Anatomy: 0/${lab.anatomy.fragments.length}`);
    expect(scoreBar).toHaveTextContent(`Sign-off: 0/${lab.signoff.cases.length}`);
  });
});

/* -------------------------------------------------------------------------- */
/* 6. CourseCurriculumStudio Before/After Pair Rendering (spec §5.1 & §5.3)   */
/* -------------------------------------------------------------------------- */
describe("CourseCurriculumStudio — Course 11 before/after pairs (spec §5.1 & §5.3)", () => {
  it("renders course-before-after-edit-reroll (and pairs 2 & 3) with two <img> elements carrying explicit width and height", () => {
    const creativeDirection = loadCourse("creative-direction");
    render(
      <CourseCurriculumStudio
        courses={[creativeDirection]}
        activeCourseId={creativeDirection.id}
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
        progress={createDefaultProgress("2026-12-08T00:00:00.000Z")}
        onImportProgress={vi.fn()}
        onResetProgress={vi.fn()}
        learningDepthMode="pro"
      />,
    );

    expect(
      screen.getByTestId("course-card-creative-direction"),
    ).toBeInTheDocument();
    expect(screen.getByTestId("image-brief-lab")).toBeInTheDocument();

    // Step 1 is expanded by default and contains pair 1: course-before-after-edit-reroll
    const pair1 = screen.getByTestId("course-before-after-edit-reroll");
    const pair1Images = pair1.querySelectorAll("img");
    expect(pair1Images).toHaveLength(2);
    for (const img of pair1Images) {
      expect(img).toHaveAttribute("width", "1376");
      expect(img).toHaveAttribute("height", "768");
      expect(img.getAttribute("alt")?.trim().length).toBeGreaterThan(0);
      expect(img.getAttribute("src")).toMatch(
        /^\/media\/creative-direction\/pair-1-(before|after)\.jpg$/,
      );
    }

    // Expand Step 4 and Step 5 to verify Pairs 2 and 3 also render explicit dimensions
    const step4Toggle = screen.getByRole("button", {
      name: /Edits that keep things fixed/i,
    });
    fireEvent.click(step4Toggle);
    const pair2 = screen.getByTestId("course-before-after-preserve-list");
    const pair2Images = pair2.querySelectorAll("img");
    expect(pair2Images).toHaveLength(2);
    for (const img of pair2Images) {
      expect(img).toHaveAttribute("width", "1376");
      expect(img).toHaveAttribute("height", "768");
    }

    const step5Toggle = screen.getByRole("button", {
      name: /Typography & localization/i,
    });
    fireEvent.click(step5Toggle);
    const pair3 = screen.getByTestId("course-before-after-typo-localize");
    const pair3Images = pair3.querySelectorAll("img");
    expect(pair3Images).toHaveLength(2);
    for (const img of pair3Images) {
      expect(img).toHaveAttribute("width", "1376");
      expect(img).toHaveAttribute("height", "768");
    }
  });
});
