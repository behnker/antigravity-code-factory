/**
 * v3.7.0 — spec plans/modern-web-guidance-integration-spec.md §3.4 & §4 Task 5
 * (Course 14 `native-first-web`, `native-triage-lab`, Baseline policy engine,
 * Proof Gallery, and 22/22 skill traceability across all 15 courses 00–14).
 */
import fs from "node:fs";
import path from "node:path";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { CourseEmblem, getCourseVisualTheme } from "@/components/CourseEmblem";
import { InteractiveMicroLab } from "@/components/InteractiveMicroLab";
import { ProofGalleryPanel } from "@/components/ProofGalleryPanel";
import {
  evaluateBaselinePolicyScenario,
  evaluateNativeTriageLab,
} from "@/lib/micro-lab-engine";
import {
  CourseSchema,
  NativeTriageLabSchema,
  type Course,
  type NativeTriageLab,
} from "@/lib/schemas";

const ACADEMY_ROOT = path.resolve(__dirname, "..");
const COURSES_DIR = path.join(ACADEMY_ROOT, "content", "courses");
const REPO_SKILLS_DIR = path.resolve(ACADEMY_ROOT, "..", "skills");

function loadCourse(slug: string): Course {
  const raw = JSON.parse(
    fs.readFileSync(path.join(COURSES_DIR, slug, "course.json"), "utf8"),
  );
  return CourseSchema.parse(raw);
}

function loadAllCourses(): Course[] {
  return fs
    .readdirSync(COURSES_DIR, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => loadCourse(entry.name))
    .toSorted((a, b) => a.number - b.number);
}

describe("NativeTriageLabSchema & evaluateNativeTriageLab", () => {
  const course14 = loadCourse("native-first-web");
  const lab = course14.microLab as NativeTriageLab;

  it("validates Course 14 native-triage-lab and rejects malformed labs", () => {
    expect(NativeTriageLabSchema.safeParse(lab).success).toBe(true);
    expect(
      NativeTriageLabSchema.safeParse({ ...lab, cases: lab.cases.slice(0, 2) }).success,
    ).toBe(false);
    expect(
      NativeTriageLabSchema.safeParse({ ...lab, policyScenarios: [] }).success,
    ).toBe(false);
  });

  it("scores Keep/Drop triage deterministically and evaluates Baseline policy scenarios", () => {
    const empty = evaluateNativeTriageLab(lab, {}, {
      target: "widely-available",
      maxFallbackLines: 20,
      allowPolyfills: false,
    });
    expect(empty.passed).toBe(false);
    expect(empty.correctCount).toBe(0);
    expect(empty.scorePercent).toBe(0);
    expect(empty.policyResults.map((r) => r.decision)).toEqual([
      "ship-native",
      "ship-with-fallback",
      "reject-or-redesign",
    ]);

    const strictConfig = {
      target: "newly-available" as const,
      maxFallbackLines: 10,
      allowPolyfills: true,
    };
    const allKeep = evaluateNativeTriageLab(
      lab,
      {
        "academy-four-domain": "keep",
        "academy-repository": "keep",
        "nodelist-spread": "drop",
        "popover-fallback": "drop",
      },
      strictConfig,
    );
    expect(allKeep.passed).toBe(true);
    expect(allKeep.scorePercent).toBe(100);
    expect(allKeep.policyResults[1].decision).toBe("reject-or-redesign");
    expect(allKeep.policyResults[2].decision).toBe("reject-or-redesign");

    const zeroFallbackNewly = evaluateBaselinePolicyScenario(
      {
        id: "newly-zero",
        feature: "Popover hint",
        baselineStatus: "newly-available",
        fallbackLines: 0,
        requiresExternalPolyfill: false,
      },
      { target: "newly-available", maxFallbackLines: 20, allowPolyfills: false },
    );
    expect(zeroFallbackNewly.decision).toBe("ship-native");
  });
});

describe("InteractiveMicroLab native-triage-lab & Course 14 UI", () => {
  const course14 = loadCourse("native-first-web");
  const lab = course14.microLab as NativeTriageLab;

  it("renders native-triage-lab, tracks Keep/Drop answers, updates policy simulator, and marks lab complete", () => {
    const onMarkComplete = vi.fn();
    render(
      <InteractiveMicroLab
        lab={lab}
        learningDepthMode="pro"
        isCompleted={false}
        onMarkComplete={onMarkComplete}
      />,
    );

    expect(screen.getByTestId("native-triage-lab")).toBeInTheDocument();
    expect(screen.getByTestId("native-triage-score")).toHaveTextContent("0/4 triaged · 0%");

    fireEvent.click(screen.getByTestId("native-triage-case-academy-four-domain-keep"));
    fireEvent.click(screen.getByTestId("native-triage-case-academy-repository-keep"));
    fireEvent.click(screen.getByTestId("native-triage-case-nodelist-spread-drop"));
    fireEvent.click(screen.getByTestId("native-triage-case-popover-fallback-drop"));

    expect(screen.getByTestId("native-triage-score")).toHaveTextContent("4/4 triaged · 100%");
    expect(screen.getByTestId("native-triage-complete")).toHaveTextContent("Progress saved");
    expect(onMarkComplete).toHaveBeenCalledWith("native-first-web-triage-lab");

    fireEvent.change(screen.getByTestId("native-policy-fallback-lines"), {
      target: { value: "10" },
    });
    expect(screen.getByTestId("native-policy-result-anchor-positioning-custom")).toHaveTextContent(
      "reject-or-redesign",
    );

    fireEvent.change(screen.getByTestId("native-policy-target"), {
      target: { value: "newly-available" },
    });
    fireEvent.click(screen.getByTestId("native-policy-allow-polyfills"));

    fireEvent.click(screen.getByRole("button", { name: /Reset Lab/i }));
    expect(screen.getByTestId("native-triage-score")).toHaveTextContent("0/4 triaged · 0%");
  });

  it("renders CourseEmblem and ProofGalleryPanel for Course 14 native-first-web", () => {
    const theme = getCourseVisualTheme("native-first-web", 14);
    expect(theme.themeLabel).toContain("Native-First Web");

    const step6 = course14.steps.find((s) => s.id === "step-6-triage-like-a-reviewer");
    expect(step6?.proofGallery).toBeDefined();

    render(
      <div>
        <CourseEmblem slug="native-first-web" courseNumber={14} size="md" />
        <ProofGalleryPanel gallery={step6!.proofGallery!} stepId={step6!.id} />
      </div>,
    );
    expect(screen.getByText(/Academy Dogfooding Proof/i)).toBeInTheDocument();
    expect(screen.getByText(/0 findings \(\.toSorted\)/i)).toBeInTheDocument();
  });

  it("maintains 22/22 root-skill traceability across all 16 courses (00..15)", () => {
    const courses = loadAllCourses();
    expect(courses).toHaveLength(16);
    expect(courses.map((c) => c.number)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]);

    const discoveredSkills = fs
      .readdirSync(REPO_SKILLS_DIR, { withFileTypes: true })
      .filter(
        (entry) =>
          entry.isDirectory() &&
          entry.name.startsWith("cf-") &&
          fs.existsSync(path.join(REPO_SKILLS_DIR, entry.name, "SKILL.md")),
      )
      .map((entry) => entry.name)
      .toSorted();

    expect(discoveredSkills).toHaveLength(22);

    const allPrompts = courses.flatMap((c) => c.prompts);
    for (const skill of discoveredSkills) {
      expect(allPrompts.some((p) => p.skillRef === skill)).toBe(true);
    }
  });
});
