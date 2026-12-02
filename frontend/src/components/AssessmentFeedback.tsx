import { Link } from "react-router-dom";
import type { Assessment } from "../services/learning";
import { StudyMarkdown } from "../pages/study-tools/StudyShared";
import "../styles/assessment.css";

export function AssessmentFeedback({ assessment, maxPoints, kind = "written", busy, onRetry }: {
  assessment?: Assessment | null;
  maxPoints: number;
  kind?: "written" | "code";
  busy: boolean;
  onRetry: () => void;
}) {
  if (assessment?.status !== "ready") return <div className="assessment-feedback">
    <p role={busy ? "status" : undefined}>{assessment?.error || (busy ? "Checking your answer against the reference and source material…" : assessment?.status === "processing" ? "Your assessment is running. Check its status shortly." : "Your answer is saved. Check it against the study material when you’re ready.")}</p>
    <button className="btn primary" disabled={busy} onClick={onRetry}>
      {busy ? "Grading your answer…" : assessment?.status === "processing" ? "Check assessment status" : assessment?.status === "failed" || assessment?.status === "interrupted" ? "Retry AI assessment" : "Get AI feedback"}
    </button>
  </div>;
  const ungraded = assessment.outcome === "insufficient_evidence";
  const labels = { high: "High confidence", medium: "Moderate confidence", low: "Needs more evidence" };
  const citations = assessment.citations || [];
  return <section className={`assessment-feedback${ungraded ? " is-ungraded" : ""}`} aria-label="AI grading feedback">
    <header>
      <span className="eyebrow">AI assessment · {ungraded ? "Not graded" : `${assessment.earned}/${maxPoints}`}</span>
      {assessment.confidence && <span className={`assessment-confidence assessment-confidence--${assessment.confidence}`}>{labels[assessment.confidence]}</span>}
    </header>
    {assessment.verdict && <h3>{assessment.verdict}</h3>}
    {assessment.confidenceReason && <p className="assessment-evidence-reason">{assessment.confidenceReason}</p>}
    <StudyMarkdown text={assessment.feedback || ""} />
    <ul className="assessment-criteria">{assessment.criteria?.map((criterion, i) => <li key={i}>
      <strong>{criterion.description} · {criterion.points === null ? "Not graded" : `${criterion.points}/${criterion.maxPoints}`}</strong>
      <p>{criterion.reason}</p>
      {(criterion.citationNumbers || []).length > 0 && <div className="assessment-source-links">{criterion.citationNumbers?.map(number => {
        const citation = citations.find(c => c.number === number);
        return citation && <Link key={number} to={citation.href || `/${citation.source.source_type === "note" ? "notes" : "documents"}/${citation.source.source_id}`}>
          [{number}] {citation.title} · {citation.locator}
        </Link>;
      })}</div>}
    </li>)}</ul>
    <small>{assessment.basis === "sources" ? "Judged against your saved reference, rubric and cited material at assessment time." : assessment.basis === "reference" ? "Judged against the question creator’s saved answer and rubric." : "A score needs enough supporting material."}{kind === "code" && " Code was reviewed by inspection, not executed."}</small>
    {ungraded && <button className="btn secondary" disabled={busy} onClick={onRetry}>{busy ? "Checking sources…" : "Check sources and grade again"}</button>}
  </section>;
}
