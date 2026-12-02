import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api, errorMessage } from "../../services/api";
import type { QuizAttempt } from "../../services/learning";
import type {
  SessionReport,
  ProgressComparison,
} from "../../services/enrichment";
import { Icon } from "../../components/Icon";
import "../../styles/enrichment.css";
export function SessionReflection({ attempt }: { attempt: QuizAttempt }) {
  const [report, setReport] = useState<SessionReport | null>(null),
    [comparison, setComparison] = useState<ProgressComparison | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const reviewPreviousId = attempt.review?.previousAttemptId;
  const navigate = useNavigate(),
    live = useRef(true),
    inFlight = useRef(false),
    fingerprint = JSON.stringify([attempt.answers, attempt.assessments]);
  useEffect(() => {
    live.current = true;
    const controller = new AbortController();
    setReport(null);
    setError("");
    void api<{ report: SessionReport }>(
      `/learning/attempts/${attempt._id}/report`,
      { method: "POST", body: {}, signal: controller.signal },
    )
      .then((r) => {
        if (live.current) setReport(r.report);
      })
      .catch((e) => {
        if (live.current && !controller.signal.aborted)
          setError(errorMessage(e));
      });
    if (reviewPreviousId)
      void api<{ comparison: ProgressComparison }>(
        `/learning/attempts/${attempt._id}/comparison`,
        { signal: controller.signal },
      )
        .then((r) => {
          if (live.current) setComparison(r.comparison);
        })
        .catch((e) => {
          if (live.current && !controller.signal.aborted)
            setError(errorMessage(e));
        });
    return () => {
      live.current = false;
      controller.abort();
    };
  }, [attempt._id, reviewPreviousId, fingerprint]);
  async function retryReport() {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError("");
    try {
      const r = await api<{ report: SessionReport }>(
        `/learning/attempts/${attempt._id}/report`,
        { method: "POST", body: { refresh: true } },
      );
      if (live.current) setReport(r.report);
    } catch (e) {
      if (live.current) setError(errorMessage(e));
    } finally {
      inFlight.current = false;
      if (live.current) setBusy(false);
    }
  }
  async function review(attemptId: string, questionId: string) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError("");
    try {
      const r = await api<{ attempt: QuizAttempt }>("/learning/reviews", {
        method: "POST",
        body: { requestId: crypto.randomUUID(), attemptId, questionId },
      });
      navigate(`/learning/attempts/${r.attempt._id}`);
    } catch (e) {
      if (live.current) setError(errorMessage(e));
    } finally {
      inFlight.current = false;
      if (live.current) setBusy(false);
    }
  }
  useEffect(() => {
    if (report?.status !== "processing") return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void api<{ report: SessionReport }>(
        `/learning/attempts/${attempt._id}/report`,
        { method: "POST", body: {}, signal: controller.signal },
      )
        .then((r) => {
          if (live.current) setReport(r.report);
        })
        .catch((e) => {
          if (live.current && !controller.signal.aborted)
            setError(errorMessage(e));
        });
    }, 3000);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [attempt._id, report]);
  const first = attempt.summary.misses[0];
  return (
    <div className="session-reflection">
      {error && (
        <p role="alert">
          {error}
          <button
            className="text-link"
            disabled={busy}
            onClick={() => void retryReport()}
          >
            Retry report
          </button>
        </p>
      )}
      <section className="reflection-report">
        <span className="eyebrow">Your session, in perspective</span>
        <h2>What to take into your next session</h2>
        {!report ? (
          <p role="status">
            Preparing your session report. Your answers are already saved.
          </p>
        ) : (
          <>
            <p>{report.overview}</p>
            <span className="reflection-label">
              {report.source === "ai"
                ? "AI-assisted interpretation · may be imperfect"
                : "Automatic report from your saved scores"}
            </span>
            <div className="reflection-columns">
              <div>
                <h3>Evidence of understanding</h3>
                {report.strengths.length ? (
                  <ul>
                    {report.strengths.map((s, i) => (
                      <li key={i}>{s.comment}</li>
                    ))}
                  </ul>
                ) : (
                  <p>
                    No independently scored strengths to report yet. Start with
                    one question.
                  </p>
                )}
              </div>
              <div>
                <h3>Give these ideas another look</h3>
                {report.focusAreas.length ? (
                  <ul>
                    {report.focusAreas.map((s, i) => (
                      <li key={i}>{s.comment}</li>
                    ))}
                  </ul>
                ) : (
                  <p>
                    No scored gaps identified in this session. Try a different
                    example next.
                  </p>
                )}
              </div>
            </div>
            <h3>Your next small steps</h3>
            <ol>
              {report.nextSteps.map((s, i) => (
                <li key={i}>{s}</li>
              ))}
            </ol>
            {report.recommendations.length > 0 && (
              <>
                <h3>Materials to revisit</h3>
                <div className="reflection-materials">
                  {report.recommendations.map((r) => (
                    <Link key={r.id} to={r.href}>
                      <Icon
                        name={r.type === "book" ? "book" : "note"}
                        size={17}
                      />
                      {r.title}
                    </Link>
                  ))}
                </div>
              </>
            )}
            <p className="enrichment-muted">
              {report.coverage} Scores on written/code answers are advisory.
              Revealing a reference does not demonstrate learning.
            </p>
            {report.retryable && (
              <button
                className="text-link"
                disabled={busy}
                onClick={() => void retryReport()}
              >
                {busy
                  ? "Preparing…"
                  : report.status === "processing"
                    ? "Check report status"
                    : "Try AI interpretation"}
              </button>
            )}
          </>
        )}
      </section>
      {comparison ? (
        <section className="progress-comparison">
          <span className="eyebrow">See how far you’ve come</span>
          <h2>
            {comparison.status === "improved"
              ? "A little progress, backed by an answer."
              : comparison.status === "mixed_progress"
                ? "Some details are getting clearer."
                : "One idea, revisited."}
          </h2>
          <p>{comparison.topic}</p>
          <div className="comparison-scores">
            <span>
              Earlier{" "}
              <strong>
                {comparison.before ?? "Not scored"}
                {comparison.before !== null && ` / ${comparison.possible}`}
              </strong>
            </span>
            <span aria-hidden="true">→</span>
            <span>
              This time{" "}
              <strong>
                {comparison.after ?? "Awaiting score"}
                {comparison.after !== null && ` / ${comparison.possible}`}
              </strong>
            </span>
          </div>
          <p>{comparison.feedback}</p>
          {comparison.advisory && (
            <p className="reflection-label">
              Both written/code assessments use the saved rubric. AI feedback
              may be imperfect.
            </p>
          )}
          <details>
            <summary>Compare your own words</summary>
            <div className="reflection-columns">
              <div>
                <h3>Earlier answer</h3>
                <pre>
                  {comparison.previousAnswer === null
                    ? "No independent answer"
                    : String(comparison.previousAnswer)}
                </pre>
              </div>
              <div>
                <h3>This answer</h3>
                <pre>
                  {comparison.currentAnswer === null
                    ? "No independent answer"
                    : String(comparison.currentAnswer)}
                </pre>
              </div>
            </div>
          </details>
          {comparison.criteria.length > 0 && (
            <ul>
              {comparison.criteria.map((c, i) => (
                <li key={i}>
                  <strong>{c.description}</strong> · {c.before ?? "—"} →{" "}
                  {c.after ?? "Not graded"}/{c.possible}
                  <p>{c.reason}</p>
                </li>
              ))}
            </ul>
          )}
          <div className="actions">
            <Link className="btn secondary" to="/learning">
              Finish for now
            </Link>
            {comparison.next ? (
              <button
                className="btn primary"
                disabled={busy}
                onClick={() =>
                  void review(
                    comparison.next!.attemptId,
                    comparison.next!.questionId,
                  )
                }
              >
                Keep practicing
              </button>
            ) : (
              <Link className="btn primary" to="/study-tools/new?kind=quiz">
                Try a different question
              </Link>
            )}
          </div>
        </section>
      ) : (
        first &&
        !attempt.review && (
          <section className="review-invitation">
            <Icon name="spark" size={28} />
            <div>
              <span className="eyebrow">See how far you’ve come</span>
              <h2>Try one idea again.</h2>
              <p>{first.topic}</p>
              <p className="enrichment-muted">
                Answer without the reference. We’ll compare this attempt with
                your earlier response.
              </p>
              <button
                className="btn primary"
                disabled={busy}
                onClick={() => void review(attempt._id, first.questionId)}
              >
                {busy ? "Opening your review…" : "Try it again"}
              </button>
            </div>
          </section>
        )
      )}
    </div>
  );
}
