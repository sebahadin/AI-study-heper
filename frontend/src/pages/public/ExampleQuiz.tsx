import { lazy, Suspense, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../../auth/AuthProvider';
import { authLink } from '../../auth/destination';
import { Icon } from '../../components/Icon';
import { exampleQuestions } from './exampleData';
import { emptyQuiz, type ExampleQuizState } from './exampleSession';
import { ExampleDialog } from './ExampleDialog';

const CodeEditor = lazy(() => import('../../components/CodeAnswerEditor'));

export default function ExampleQuiz({ quiz, onChange }: { quiz: ExampleQuizState; onChange: (quiz: ExampleQuizState) => void }) {
  const { user } = useAuth();
  const [confirmRestart, setConfirmRestart] = useState(false);
  const [rubric, setRubric] = useState<Record<string, boolean>>({});
  const focusHeading = useRef<HTMLHeadingElement>(null);
  const question = exampleQuestions[quiz.position];
  const reviewed = quiz.reviewed.includes(question.id);
  const revealed = quiz.revealed.includes(question.id);
  const answer = quiz.answers[question.id];
  const answered = question.kind === 'choice' ? typeof answer === 'number' : typeof answer === 'string' && !!answer.trim();
  const correct = !revealed && answer === question.correctIndex;
  function move(position: number) { onChange({ ...quiz, position }); requestAnimationFrame(() => focusHeading.current?.focus({ preventScroll: true })); }
  function submit(reveal = false) {
    onChange({ ...quiz, reviewed: [...new Set([...quiz.reviewed, question.id])], revealed: reveal ? [...new Set([...quiz.revealed, question.id])] : quiz.revealed });
  }
  function restart() { setRubric({}); onChange(emptyQuiz()); setConfirmRestart(false); requestAnimationFrame(() => focusHeading.current?.focus()); }
  const choices = exampleQuestions.filter(q => q.kind === 'choice');
  const choiceCorrect = choices.filter(q => quiz.reviewed.includes(q.id) && !quiz.revealed.includes(q.id) && quiz.answers[q.id] === q.correctIndex).length;
  const openReviewed = exampleQuestions.filter(q => q.kind !== 'choice' && quiz.reviewed.includes(q.id)).length;

  if (quiz.finished) return <section className="example-results"><span className="example-results-icon"><Icon name="check" size={32} /></span><p className="public-kicker">A little clearer than before</p><h2>Your practice, reflected.</h2><p>Choice questions use an answer key. Written and code responses are for self-review here.</p><div className="example-result-stats"><div><strong>{choiceCorrect}<small> / 3</small></strong><span>choice questions correct</span></div><div><strong>{openReviewed}<small> / 2</small></strong><span>open answers reviewed</span></div></div><ul className="example-result-list">{exampleQuestions.map((q, i) => <li key={q.id}><span className="example-result-number">0{i + 1}</span><div><strong>{q.prompt}</strong><span>{!quiz.reviewed.includes(q.id) ? 'Not reviewed' : quiz.revealed.includes(q.id) ? 'Reference revealed · no credit awarded' : q.kind !== 'choice' ? 'Self-review · no AI grade' : quiz.answers[q.id] === q.correctIndex ? 'Correct' : 'Revisit this idea'}</span></div><button type="button" className="public-inline-link" onClick={() => onChange({ ...quiz, finished: false, position: i })}>Review<Icon name="chevron" size={13} /></button></li>)}</ul><div className="example-results-actions"><button type="button" className="btn secondary" onClick={() => setConfirmRestart(true)}>Practice again</button><Link className="btn primary" to={user ? '/learning' : authLink('register', '/learning')}>Start your learning history<Icon name="chevron" size={14} /></Link></div><small>Example results stay in this tab. They are not added to an account.</small>{confirmRestart && <ExampleDialog title="Start another practice?" onClose={() => setConfirmRestart(false)}><p>This clears the example quiz answers. Your note stays as it is.</p><div className="modal-actions"><button className="btn secondary" onClick={() => setConfirmRestart(false)}>Keep results</button><button className="btn primary" onClick={restart}>Start again</button></div></ExampleDialog>}</section>;

  return <section className="example-quiz" aria-label="Example practice quiz">
    <div className="example-panel-heading"><div><p className="public-kicker">Recall, then reflect</p><h2>Put the idea into practice.</h2><p>Five questions. Three ways to show what you understand.</p></div><span className="example-label">Sample quiz · No AI calls</span></div>
    <nav className="example-question-map" aria-label="Quiz questions">{exampleQuestions.map((q, i) => <button type="button" key={q.id} aria-label={`Question ${i + 1}${quiz.reviewed.includes(q.id) ? ', reviewed' : ''}`} aria-current={quiz.position === i ? 'step' : undefined} onClick={() => move(i)}><span>{i + 1}</span><small>{q.kind === 'choice' ? 'Choice' : q.kind === 'written' ? 'Written' : 'Code'}</small>{quiz.reviewed.includes(q.id) && <Icon name="check" size={13} />}</button>)}</nav>
    <div className="example-question-body"><p className="public-kicker">{question.kind === 'code' ? 'Python · Code by inspection' : question.kind === 'written' ? 'In your own words' : 'Choose one answer'}</p><h3 ref={focusHeading} tabIndex={-1}>Question {quiz.position + 1} of 5</h3><p className="example-question-prompt">{question.prompt}</p>
      {question.kind === 'choice' ? <fieldset className="example-quiz-options" disabled={reviewed}><legend className="sr-only">Choose your answer</legend>{question.options?.map((option, i) => <label key={option} className={`${answer === i ? 'is-selected ' : ''}${reviewed && i === question.correctIndex ? 'is-correct' : reviewed && answer === i ? 'is-incorrect' : ''}`}><input type="radio" name={question.id} checked={answer === i} onChange={() => onChange({ ...quiz, answers: { ...quiz.answers, [question.id]: i } })} /><span aria-hidden="true">{String.fromCharCode(65 + i)}</span><span>{option}</span>{reviewed && i === question.correctIndex && <Icon name="check" size={17} />}</label>)}</fieldset> : question.kind === 'written' ? <label className="example-answer-field">Your explanation<textarea rows={6} maxLength={12000} value={typeof answer === 'string' ? answer : ''} readOnly={reviewed} onChange={event => onChange({ ...quiz, answers: { ...quiz.answers, [question.id]: event.target.value } })} placeholder="Explain why the decision is safe, and what would happen without sorted order." /></label> : <Suspense fallback={<p role="status">Opening the code editor…</p>}><CodeEditor label="Your example code answer" language="python" value={typeof answer === 'string' ? answer : question.starterCode || ''} readOnly={reviewed} onChange={value => onChange({ ...quiz, answers: { ...quiz.answers, [question.id]: value } })} /></Suspense>}
      {!reviewed ? <div className="example-answer-actions"><button type="button" className="btn primary" disabled={!answered} onClick={() => submit()}>{question.kind === 'choice' ? 'Check answer' : 'Compare with reference'}</button><button type="button" className="public-inline-link" onClick={() => submit(true)}>Reveal reference instead</button></div> : <div className={`example-feedback${question.kind === 'choice' ? correct ? ' is-correct' : ' is-review' : ''}`} role="region" aria-label="Answer feedback"><h4>{revealed ? 'Reference revealed' : question.kind !== 'choice' ? 'Compare your reasoning' : correct ? 'That’s right.' : 'A useful idea to revisit.'}</h4>{question.kind === 'code' ? <pre><code>{question.reference}</code></pre> : <p>{question.reference}</p>}<p>{question.explanation}</p>{question.rubric && <fieldset className="example-rubric"><legend>Self-review checklist · no AI grade</legend>{question.rubric.map((criterion, i) => <label key={criterion}><input type="checkbox" checked={!!rubric[`${question.id}-${i}`]} onChange={event => setRubric(previous => ({ ...previous, [`${question.id}-${i}`]: event.target.checked }))} />{criterion}</label>)}</fieldset>}</div>}
    </div>
    <div className="example-quiz-navigation"><button type="button" className="btn secondary" disabled={quiz.position === 0} onClick={() => move(quiz.position - 1)}>Previous</button><span>{quiz.reviewed.length} of 5 reviewed</span>{quiz.position < 4 ? <button type="button" className="btn secondary" onClick={() => move(quiz.position + 1)}>Next<Icon name="chevron" size={13} /></button> : <button type="button" className="btn primary" onClick={() => onChange({ ...quiz, finished: true })}>See results<Icon name="chevron" size={13} /></button>}</div>
  </section>;
}
