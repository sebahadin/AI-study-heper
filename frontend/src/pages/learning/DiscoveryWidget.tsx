import { useEffect, useId, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useStudySuggestions } from "../../components/StudySuggestions";
import { StudyMarkdown } from "../study-tools/StudyShared";
import { AssessmentFeedback } from "../../components/AssessmentFeedback";
import { Icon } from "../../components/Icon";
import "../../styles/enrichment.css";
export default function DiscoveryWidget({
  compact = false,
  onDismiss,
}: {
  compact?: boolean;
  onDismiss?: () => void;
}) {
  const { session, refresh, loading, busy, error, retry, interact, quiz, answer, grade, answerDraft, setAnswerDraft } =
      useStudySuggestions(),
    navigate = useNavigate(),
    heading = useId(),
    cardControl = useRef<HTMLButtonElement>(null),
    answerId = useId();
  const [count, setCount] = useState(5),
    [dismissed, setDismissed] = useState(false),
    [questionSide, setQuestionSide] = useState<string | null>(null);
  useEffect(() => {
    setCount(session?.suggestedCount || 5);
    setDismissed(false);
  }, [session?._id, session?.suggestedCount]);
  const ready = session?.status === "ready",
    card = ready ? session.cards[session.position] : null,
    cardKey = session ? `${session._id}:${session.position}` : "",
    showingAnswer = !!card?.revealed && questionSide !== cardKey;
  async function flip() {
    if (!card || busy) return;
    if (card.revealed) {
      setQuestionSide(showingAnswer ? cardKey : null);
    } else {
      setQuestionSide(null);
      await interact("reveal");
    }
  }
  async function advance() {
    await interact("next");
    setTimeout(() => cardControl.current?.focus({ preventScroll: true }), 0);
  }
  const waiting =
    refresh?.status === "waiting_for_materials"
      ? "Your recent materials need searchable text before Classmate can suggest supported questions. Keep writing or let indexing finish."
      : refresh?.status === "daily_limit"
        ? "You’re caught up for today. Keep studying; new suggestions will return tomorrow."
        : "Your next three questions will appear automatically after you spend some time with your courses, books, notes or other study materials.";
  return (
    <section
      className={`discovery-widget${compact ? " discovery-widget--compact" : ""}`}
      aria-labelledby={heading}
    >
      <header className="panel-heading">
        <div>
          <span className="eyebrow">Inspired by your recent studying</span>
          <h2 id={heading}>Three ideas worth revisiting.</h2>
        </div>
      </header>
      <p className="enrichment-muted">
        Classmate uses what you’ve recently explored and practiced to suggest
        questions from your materials.
      </p>
      {error && (
        <p className="study-error" role="alert">
          {error}
        </p>
      )}
      {loading ? (
        <p role="status">Finding your latest suggestions…</p>
      ) : session?.status === "generating" || (busy && !ready) ? (
        <p role="status">
          Connecting your recent activity with useful questions… You can keep
          studying.
        </p>
      ) : !ready ? (
        <div className="discovery-start">
          <Icon name="spark" size={30} />
          <p>{waiting}</p>
          {refresh?.status === "waiting_for_materials" && (
            <Link className="text-link" to="/documents/upload">
              Add readable material
            </Link>
          )}
          {(error || refresh?.status === "retry_later") && (
            <button
              className="btn secondary"
              disabled={
                busy ||
                (!!refresh?.nextAt && Date.parse(refresh.nextAt) > Date.now())
              }
              onClick={() => void retry()}
            >
              Retry suggestions
            </button>
          )}
        </div>
      ) : session.completed ? (
        <div className="discovery-complete">
          <Icon name="check" size={26} />
          <h3>A useful pause. Want to try those ideas?</h3>
          <p>
            You’ve explored these three answers. A new set will appear after a
            little time and more study activity.
          </p>
          {busy && (
            <p role="status">
              Preparing new questions from what you’ve studied since…
            </p>
          )}
          {!dismissed && (
            <>
              <label>
                Practice questions
                <input
                  aria-label="Suggested quiz question count"
                  type="number"
                  min={1}
                  max={10}
                  value={count}
                  onChange={(e) => setCount(Number(e.target.value))}
                />
              </label>
              <p className="enrichment-muted">
                Suggested {session.suggestedCount} based on your recent
                sessions. Adjust it to suit your time.
              </p>
              <div className="actions">
                <button
                  className="btn primary"
                  disabled={
                    busy || !Number.isInteger(count) || count < 1 || count > 10
                  }
                  onClick={() =>
                    void quiz(count).then((id) => {
                      if (id) navigate(`/study-tools/${id}`);
                    })
                  }
                >
                  {busy ? "Preparing…" : "Preview practice quiz"}
                </button>
                <button
                  className="text-link"
                  onClick={() => {
                    setDismissed(true);
                    onDismiss?.();
                  }}
                >
                  Finish for now
                </button>
              </div>
            </>
          )}
        </div>
      ) : (
        card && (
          <>
            <div className="discovery-card-meta">
              <span>{card.topic}</span>
              <span aria-live="polite">{session.position + 1} of 3</span>
            </div>
            <div
              key={cardKey}
              className={`discovery-flip${showingAnswer ? " is-revealed" : ""}`}
            >
              <div className="discovery-flip-inner">
                <article
                  className="discovery-card-face discovery-card-front"
                  aria-hidden={showingAnswer}
                  inert={showingAnswer}
                >
                  <span className="eyebrow">Give it a thought</span>
                  <h3>{card.front}</h3>
                  <span className="discovery-card-hint" aria-hidden="true">
                    <Icon name="flip" size={16} /> Flip for answer
                  </span>
                </article>
                <article
                  className="discovery-card-face discovery-card-back"
                  id={answerId}
                  aria-hidden={!showingAnswer}
                  inert={!showingAnswer}
                >
                  <span className="eyebrow">An idea to take with you</span>
                  {card.revealed && (
                    <>
                      <StudyMarkdown text={card.back || ""} />
                      {card.explanation && <p>{card.explanation}</p>}
                    </>
                  )}
                  <span className="discovery-card-hint" aria-hidden="true">
                    <Icon name="flip" size={16} /> Flip to question
                  </span>
                </article>
              </div>
              <button
                ref={cardControl}
                type="button"
                className="discovery-flip-trigger"
                aria-label={`${showingAnswer ? "Show question" : "Flip for answer"}: ${card.front}`}
                aria-expanded={showingAnswer}
                aria-controls={answerId}
                aria-describedby={showingAnswer ? answerId : undefined}
                aria-disabled={busy}
                aria-busy={busy}
                onClick={() => void flip()}
              />
            </div>
            <p className="discovery-reason">
              <Icon name="spark" size={14} />
              {card.reason}
            </p>
            {card.revealed && (
              <div className="discovery-sources">
                {card.citations?.map((c) => (
                  <Link
                    key={c.number}
                    to={
                      c.href ||
                      `/${c.source.source_type === "note" ? "notes" : "documents"}/${c.source.source_id}`
                    }
                    onClick={onDismiss}
                  >
                    [{c.number}] {c.title} · {c.locator}
                  </Link>
                ))}
              </div>
            )}
            {!card.revealed && !card.answer && <form className="discovery-recall-form" onSubmit={event => {
              event.preventDefault();
              if (answerDraft.trim() && !busy) void answer(answerDraft);
            }}>
              <label>Try an answer before flipping (optional)
                <textarea aria-label="Your flashcard answer" rows={3} maxLength={12000} value={answerDraft} disabled={busy}
                  placeholder="Explain it in your own words…" onChange={event => setAnswerDraft(event.target.value)} />
              </label>
              <button className="btn secondary" type="submit" disabled={busy || !answerDraft.trim()}>{busy ? "Checking your answer…" : "Check my answer"}</button>
            </form>}
            {card.answer && <div className="discovery-recall-feedback">
              <details><summary>Your saved answer</summary><StudyMarkdown text={card.answer.value} /></details>
              <AssessmentFeedback assessment={card.answer.assessment} maxPoints={2} busy={busy} onRetry={() => void grade()} />
            </div>}
            <div className="actions">
              <button
                className="btn primary"
                disabled={busy}
                onClick={() => void (card.revealed ? advance() : flip())}
              >
                {busy
                  ? "Saving…"
                  : card.revealed
                    ? session.position === 2
                      ? "Finish these cards"
                      : "Next flashcard"
                    : "Reveal answer"}
              </button>
              <Link
                className="text-link"
                to={`/study-tools/${session.artifactId}`}
                onClick={onDismiss}
              >
                Review full draft
              </Link>
            </div>
          </>
        )
      )}
      <p className="discovery-footnote">
        Revealing answers is practice, not evidence of mastery.
      </p>
    </section>
  );
}
export function DiscoveryPreview() {
  const { session, refresh, busy, setOpen } = useStudySuggestions();
  const current =
    session?.status === "ready" && !session.completed
      ? session.cards[session.position]
      : null;
  return (
    <section className="discovery-preview panel">
      <span className="discovery-preview-icon">
        <Icon name="cards" size={26} />
      </span>
      <div>
        <span className="eyebrow">From what you’ve been exploring</span>
        <h2>
          {current
            ? current.front
            : busy || refresh?.status === "generating"
              ? "Your next ideas are taking shape."
              : session?.completed
                ? "A little recall, a useful connection."
                : "Your studying can spark a useful question."}
        </h2>
        <p>
          {current
            ? current.reason
            : session?.completed
              ? "New suggestions will arrive after more study activity."
              : "Explore a course, book or note. Classmate will suggest three questions automatically."}
        </p>
      </div>
      <button className="btn secondary" onClick={() => setOpen(true)}>
        Study suggestions
        <Icon name="chevron" size={16} />
      </button>
    </section>
  );
}
