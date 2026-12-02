import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { AssessmentFeedback } from "./AssessmentFeedback";
import type { Assessment } from "../services/learning";
const assessment: Assessment = { status: "ready", outcome: "graded", verdict: "Correct", earned: 2, confidence: "high",
  confidenceReason: "The creator’s reference and paragraph directly establish the answer.", basis: "sources", feedback: "Correct. Your explanation follows the reference.",
  criteria: [{ description: "Explain ordered elimination.", maxPoints: 2, points: 2, reason: "The answer explains sorted input.", citationNumbers: [1] }],
  citations: [{ number: 1, chunk_id: "note-"+"a".repeat(64), source: { source_type: "note", source_id: "a".repeat(24), source_version: "v1", index_generation: "g1" }, title: "Search ordering", locator: "paragraph 1", href: "/notes/"+"a".repeat(24) }] };
function mount(value: Assessment | null, extra = {}) {
  const retry = vi.fn(); render(<MemoryRouter><AssessmentFeedback assessment={value} maxPoints={2} busy={false} onRetry={retry} {...extra} /></MemoryRouter>); return retry;
}
describe("Evidence-aware grading feedback", () => {
  it("shows a decisive verdict, evidence confidence, criterion score and authorized source link", () => {
    mount(assessment);
    expect(screen.getByRole("heading", { name: "Correct" })).toBeVisible();
    expect(screen.getByText("High confidence")).toBeVisible();
    expect(screen.getByText(assessment.confidenceReason!)).toBeVisible();
    expect(screen.getByRole("link", { name: /Search ordering/ })).toHaveAttribute("href", "/notes/"+"a".repeat(24));
    expect(screen.queryByText(/Code was reviewed/)).not.toBeInTheDocument();
  });
  it("shows a source-limited abstention without displaying a zero or claiming the answer is wrong", async () => {
    const retry = mount({ ...assessment, outcome: "insufficient_evidence", earned: null, verdict: "Not graded", confidence: "low", confidenceReason: "The reference is ambiguous.",
      criteria: [{ description: "Explain ordered elimination.", maxPoints: 2, points: null, reason: "The reference needs clarification.", citationNumbers: [] }] });
    expect(screen.getByText("Needs more evidence")).toBeVisible(); expect(screen.queryByText(/0\/2/)).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Not graded" })).toBeVisible();
    await userEvent.setup().click(screen.getByRole("button", { name: "Check sources and grade again" })); expect(retry).toHaveBeenCalledOnce();
  });
  it("identifies creator-reference grading and clearly describes code inspection", () => {
    mount({ ...assessment, basis: "reference", citations: [], criteria: [] }, { kind: "code" });
    expect(screen.getByText(/question creator’s saved answer and rubric/)).toHaveTextContent("Code was reviewed by inspection, not executed.");
  });
  it("keeps failed grading actionable and does not invent a score", async () => {
    const retry = mount({ status: "failed", error: "Your answer is saved." });
    expect(screen.getByText("Your answer is saved.")).toBeVisible();
    await userEvent.setup().click(screen.getByRole("button", { name: "Retry AI assessment" })); expect(retry).toHaveBeenCalledOnce();
  });
});
