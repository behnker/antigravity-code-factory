import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { CourseSchema, type Course } from "@/lib/schemas";
import { InteractiveMicroLab } from "@/components/InteractiveMicroLab";
import { CourseEmblem, getCourseVisualTheme } from "@/components/CourseEmblem";
import { ProofGalleryPanel } from "@/components/ProofGalleryPanel";

const COURSES_ROOT = path.resolve(__dirname, "..", "content", "courses");
const REPO_ROOT = path.resolve(__dirname, "..", "..");

function loadCourse15(): Course {
  const raw = JSON.parse(
    fs.readFileSync(path.join(COURSES_ROOT, "design-archaeology", "course.json"), "utf8"),
  );
  return CourseSchema.parse(raw);
}

describe("Course 15 — Design Archaeology (ADR-0015 follow-up)", () => {
  const course15 = loadCourse15();

  it("validates Course 15 metadata, 6 ELI5+Pro steps, real repoArtifactPaths, and 5 Prompt Vault cards", () => {
    expect(course15.number).toBe(15);
    expect(course15.slug).toBe("design-archaeology");
    expect(course15.video.provider).toBe("coming_soon");
    expect(course15.steps).toHaveLength(6);
    expect(course15.prompts).toHaveLength(5);

    const promptIds = new Set(course15.prompts.map((p) => p.id));
    for (const step of course15.steps) {
      if (step.promptId) {
        expect(promptIds.has(step.promptId), `missing promptId ${step.promptId}`).toBe(true);
      }
      if (step.repoArtifactPath) {
        const artifactFull = path.join(REPO_ROOT, step.repoArtifactPath);
        expect(fs.existsSync(artifactFull), `missing repo artifact ${step.repoArtifactPath}`).toBe(true);
      }
    }

    const skillRefs = course15.prompts.map((p) => p.skillRef);
    expect(skillRefs).toEqual(
      expect.arrayContaining(["cf-design-extract", "cf-design-tokens", "cf-qa-review"]),
    );
  });

  it("renders and completes the 6-scenario design-archaeology-drill micro-lab", () => {
    expect(course15.microLab?.kind).toBe("scenario-drill");
    expect(course15.microLab?.id).toBe("design-archaeology-drill");
    if (!course15.microLab || course15.microLab.kind !== "scenario-drill") {
      throw new Error("Expected scenario-drill microLab");
    }

    const onMarkComplete = vi.fn();
    render(
      <InteractiveMicroLab
        lab={course15.microLab}
        learningDepthMode="pro"
        isCompleted={false}
        onMarkComplete={onMarkComplete}
      />,
    );

    for (const scenario of course15.microLab.scenarios) {
      const correctOption = scenario.options.find((opt) => opt.isCorrect);
      expect(correctOption).toBeDefined();
      fireEvent.click(screen.getByRole("button", { name: new RegExp(correctOption!.label.slice(0, 32).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")) }));
    }

    expect(onMarkComplete).toHaveBeenCalledWith("design-archaeology-drill");
  });

  it("renders CourseEmblem and gt-alpaca-website dogfood ProofGalleryPanel for Course 15", () => {
    const theme = getCourseVisualTheme("design-archaeology", 15);
    expect(theme.themeLabel).toContain("Design Archaeology");

    const step5 = course15.steps.find((s) => s.id === "da-step-5-honest-unknowns-proof");
    expect(step5?.proofGallery).toBeDefined();

    render(
      <div>
        <CourseEmblem slug="design-archaeology" courseNumber={15} size="md" />
        <ProofGalleryPanel gallery={step5!.proofGallery!} stepId={step5!.id} />
      </div>,
    );

    expect(screen.getAllByText(/gt-alpaca-website/i).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText(/375 \/ 768 \/ 1440px/i).length).toBeGreaterThanOrEqual(1);
  });

  it("teaches valid design-bridge.mjs --file CLI syntax (never invalid --in flag)", () => {
    const step6 = course15.steps.find((s) => s.id === "da-step-6-chain-to-gates");
    expect(step6?.codeSnippet?.code).toContain("design-bridge.mjs --file DESIGN.md --out design/tokens.json");
    expect(step6?.codeSnippet?.code).not.toContain("design-bridge.mjs --in ");
  });
});
