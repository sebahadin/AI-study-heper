import { lazy, Suspense, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useAuth } from '../../auth/AuthProvider';
import { authLink } from '../../auth/destination';
import { Icon, type IconName } from '../../components/Icon';
import { BookCover } from '../../components/PageElements';
import { FlashcardFlip } from '../../components/FlashcardFlip';
import { exampleAnswers, exampleBook, exampleCards, exampleCourse, samplePages } from './exampleData';
import { useExampleSession } from './exampleSession';
import { ExampleDialog } from './ExampleDialog';
import '../../styles/public-examples.css';

const Note = lazy(() => import('./ExampleNote'));
const Quiz = lazy(() => import('./ExampleQuiz'));
const views: { id: string; label: string; icon: IconName }[] = [
  { id: 'overview', label: 'Course', icon: 'courses' }, { id: 'book', label: 'Book', icon: 'book' },
  { id: 'note', label: 'Note', icon: 'note' }, { id: 'document', label: 'PDF', icon: 'file' },
  { id: 'cards', label: 'Flashcards', icon: 'cards' }, { id: 'quiz', label: 'Practice quiz', icon: 'play' }, { id: 'chat', label: 'Ask Classmate', icon: 'spark' },
];

function SampleDeck() {
  const [order, setOrder] = useState(exampleCards);
  const [index, setIndex] = useState(0);
  const [shuffled, setShuffled] = useState(false);
  function shuffle() {
    const next = [...order];
    for (let i = next.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [next[i], next[j]] = [next[j], next[i]]; }
    if (next[0].id === order[index].id) [next[0], next[1]] = [next[1], next[0]];
    setOrder(next); setIndex(0); setShuffled(true);
  }
  const card = order[index];
  return <section className="example-deck" onKeyDown={event => {
    if (event.key === 'ArrowRight') { event.preventDefault(); setIndex(i => Math.min(order.length - 1, i + 1)); }
    if (event.key === 'ArrowLeft') { event.preventDefault(); setIndex(i => Math.max(0, i - 1)); }
  }}>
    <div className="example-panel-heading"><div><p className="public-kicker">A little active recall</p><h2>Turn the idea over.</h2><p>Try answering before you flip. A small pause is part of the practice.</p></div><button type="button" className="btn secondary" onClick={shuffle}><Icon name="shuffle" size={15} />Shuffle</button></div>
    <div className="example-card-stack"><span className="example-card-underlay" aria-hidden="true" /><FlashcardFlip key={`${card.id}-${shuffled}`} card={{ question: card.question, options: [card.answer], correctIndex: 0 }} backContent={<><strong>{card.answer}</strong><span>{card.explanation}</span></>} /></div>
    <div className="example-deck-controls"><button type="button" className="btn secondary" disabled={index === 0} onClick={() => setIndex(i => i - 1)}>Previous</button><p role="status">Card {index + 1} of {order.length}{shuffled ? ' · Shuffled' : ''}</p><button type="button" className="btn secondary" disabled={index === order.length - 1} onClick={() => setIndex(i => i + 1)}>Next<Icon name="chevron" size={13} /></button></div>
    <p className="example-keyboard-hint">Space or Enter flips a focused card. Arrow keys move through the deck.</p><Link className="example-follow-link" to="/examples?view=quiz">Ready for a different kind of question?<span>Try the practice quiz<Icon name="chevron" size={14} /></span></Link>
  </section>;
}

function SampleDocument({ page, onPage }: { page: number; onPage: (page: number) => void }) {
  const current = samplePages[page - 1];
  return <section className="example-document"><div className="example-panel-heading"><div><p className="public-kicker">Original sample PDF</p><h2>Binary search field notes</h2><p>Two pages, a trace, and a few edge cases worth checking.</p></div><a className="btn secondary" href="/samples/binary-search-field-notes.pdf" download>Download PDF<Icon name="file" size={15} /></a></div><div className="example-paper" aria-label={`PDF text, page ${page}`}><div className="example-paper-meta"><span>Classmate / Field notes</span><span>Page {page} of 2</span></div><p className="example-paper-number">0{page}</p><h3>{current.title}</h3>{current.paragraphs.map(p => <p key={p}>{p}</p>)}<footer>Original educational sample by Classmate · The downloaded PDF contains this same text.</footer></div><nav className="example-document-pages" aria-label="PDF pages">{[1, 2].map(n => <button key={n} type="button" className="btn secondary" aria-current={n === page ? 'page' : undefined} onClick={() => onPage(n)}>Page {n}</button>)}<a href={`/samples/binary-search-field-notes.pdf#page=${page}`} target="_blank" rel="noopener noreferrer">Open PDF in a new tab ↗</a></nav><Link className="example-follow-link" to="/examples?view=chat">Wondering why the sorted order matters?<span>Inspect an explanation<Icon name="chevron" size={14} /></span></Link></section>;
}

function SampleChat() {
  const [selection, setSelection] = useState(0);
  const [sourceOpen, setSourceOpen] = useState(false);
  const { user } = useAuth();
  const answer = exampleAnswers[selection];
  const heading = useRef<HTMLHeadingElement>(null);
  return <section className="example-chat"><div className="example-panel-heading"><div><p className="public-kicker">An explanation you can follow</p><h2>Ask. Check. Understand.</h2><p>See how an answer connects back to the material.</p></div><span className="example-label">Prepared examples · No live AI</span></div><div className="example-chat-disclosure"><Icon name="file" size={19} /><p>These are authored examples based on the original sample PDF. Choose a question and inspect its source. Your note edits are not used here.</p></div><div className="example-chat-prompts" role="group" aria-label="Example questions">{exampleAnswers.map((item, i) => <button type="button" aria-pressed={selection === i} key={item.question} onClick={() => { setSelection(i); requestAnimationFrame(() => heading.current?.focus({ preventScroll: true })); }}>{item.question}<Icon name="chevron" size={13} /></button>)}</div><article className="example-chat-answer" aria-live="polite"><span className="example-chat-avatar"><Icon name="spark" size={20} /></span><div><span className="example-chat-byline">Classmate<span>Illustration of a grounded answer</span></span><h3 ref={heading} tabIndex={-1}>{answer.question}</h3><p>{answer.answer} <button type="button" className="example-citation" aria-label="Open citation 1 from Binary search field notes" onClick={() => setSourceOpen(true)}>[1]</button></p><button type="button" className="example-source-link" onClick={() => setSourceOpen(true)}><Icon name="file" size={17} /><span><strong>Binary search field notes</strong><small>PDF · Page {answer.page} · Inspect the original text</small></span><Icon name="chevron" size={15} /></button></div></article><div className="example-chat-next"><p>Bring your own questions—and your own materials.</p><Link className="btn primary" to={user ? '/chat' : authLink('register', '/chat')}>Open your study assistant<Icon name="chevron" size={15} /></Link></div>{sourceOpen && <ExampleDialog title={`Source 1 · PDF page ${answer.page}`} onClose={() => setSourceOpen(false)}><p className="public-kicker">Binary search field notes</p><h3>{samplePages[answer.page - 1].title}</h3><div className="example-source-passage">{samplePages[answer.page - 1].paragraphs.map((p, i) => <p className={i === answer.paragraph ? 'is-highlighted' : ''} key={p}>{p}</p>)}</div><footer className="public-dialog-links"><Link to={`/examples?view=document&page=${answer.page}`} onClick={() => setSourceOpen(false)}>Read the full sample page<Icon name="chevron" size={14} /></Link><a href={`/samples/binary-search-field-notes.pdf#page=${answer.page}`} target="_blank" rel="noopener noreferrer">Open PDF ↗</a></footer></ExampleDialog>}</section>;
}

function ConnectedMaterials() {
  return <div className="example-connected-materials"><Link to="/examples?view=note"><span><Icon name="note" size={24} /></span><div><small>Linked note</small><h3>Binary search, without the guesswork</h3><p>Keep the boundaries clear. Add an explanation in your own words.</p></div><Icon name="chevron" size={16} /></Link><Link to="/examples?view=document"><span><Icon name="file" size={24} /></span><div><small>Original PDF · 2 pages</small><h3>Binary search field notes</h3><p>The idea, a worked trace, and edge cases to check.</p></div><Icon name="chevron" size={16} /></Link><Link to="/examples?view=cards"><span><Icon name="cards" size={24} /></span><div><small>Recall deck · 4 cards</small><h3>Keep the useful half</h3><p>Four questions that bring the key ideas back to mind.</p></div><Icon name="chevron" size={16} /></Link></div>;
}

export default function ExamplesPage() {
  const [params, setParams] = useSearchParams();
  const requested = params.get('view') || 'overview';
  const view = views.some(v => v.id === requested) ? requested : 'overview';
  const page = params.get('page') === '2' ? 2 : 1;
  const { user } = useAuth();
  const { session, setSession, storageAvailable, reset } = useExampleSession();
  const [resetOpen, setResetOpen] = useState(false);
  const [resetVersion, setResetVersion] = useState(0);
  return <div className="public-container public-example-page">
    <nav className="public-breadcrumb" aria-label="Example location"><Link to="/">Home</Link><Icon name="chevron" size={11} /><span>Explore Classmate</span></nav>
    <header className="public-example-heading"><div><p className="public-kicker"><span />A small course. A real connection.</p><h1>Follow an idea.<br /><em>See where it takes you.</em></h1><p>An interactive sample of your study space. No account needed.</p></div><Link className="btn primary" to={user ? '/dashboard' : '/register'}>Make a space of your own<Icon name="chevron" size={15} /></Link></header>
    <div className="example-workspace"><aside className="example-sidebar"><Link className="example-course-badge" to="/examples?view=overview"><span><Icon name="courses" size={24} /></span><small>{exampleCourse.code} / Sample course</small><strong>{exampleCourse.title}</strong></Link><nav aria-label="Sample study space">{views.map(item => <Link key={item.id} to={`/examples?view=${item.id}`} aria-current={item.id === view ? 'page' : undefined}><Icon name={item.icon} size={17} /><span>{item.label}</span>{item.id === 'quiz' && session.quiz.finished && <Icon name="check" size={13} />}</Link>)}</nav><div className="example-sidebar-foot"><span><Icon name="eye" size={15} />Original, public sample content</span><button type="button" className="public-inline-link" onClick={() => setResetOpen(true)}>Reset example</button></div></aside>
      <div className="example-content" key={resetVersion}><div className="example-content-context"><span><Icon name="connections" size={14} />{exampleCourse.code}<span>/</span>{views.find(v => v.id === view)?.label}</span><span>Example workspace</span></div>
        {!storageAvailable && <p className="example-storage-notice" role="status">Browser storage is unavailable. You can still try everything here; edits and answers will be lost when you leave this page. Copy any writing you want to keep.</p>}
        <Suspense fallback={<div className="example-loading" role="status">Opening your study space…</div>}>
          {view === 'overview' && <section className="example-overview"><div className="example-panel-heading"><div><p className="public-kicker">One place to begin</p><h2>{exampleCourse.title}</h2><p>{exampleCourse.description}</p></div></div><div className="example-course-shelf"><Link className="example-shelf-book" to="/examples?view=book" aria-label="Open Search, step by step"><BookCover book={exampleBook} /><span>Open your reading<Icon name="chevron" size={13} /></span></Link><div><span className="example-label">Your next little discovery</span><h3>Search, step by step</h3><p>A sorted list. A midpoint. A smaller question. Start with the reading, then follow the connections.</p><Link className="public-inline-link" to="/examples?view=book">Step into this book<Icon name="chevron" size={14} /></Link><div className="example-shelf-counts"><span>1 linked note</span><span>1 PDF</span><span>4 recall cards</span></div></div></div><ConnectedMaterials /><Link className="example-practice-banner" to="/examples?view=quiz"><Icon name="play" size={28} /><div><strong>A little practice goes a long way.</strong><p>Five questions. Choice, written, and code. Start whenever you’re ready.</p></div><span>Try the quiz<Icon name="chevron" size={14} /></span></Link></section>}
          {view === 'book' && <section className="example-book-space"><div className="example-book-heading"><BookCover book={exampleBook} /><div><p className="public-kicker">CS 101 / Your reading space</p><h2>{exampleBook.title}</h2><p>{exampleBook.description}</p><span>Classmate · Original sample guide</span><Link className="btn primary" to="/examples?view=document">Open the field notes<Icon name="file" size={15} /></Link></div></div><div className="example-panel-heading"><div><p className="public-kicker">Go a little deeper</p><h3>Follow what connects.</h3><p>A book is a starting point. Its notes and PDFs carry the readable content.</p></div></div><ConnectedMaterials /><Link className="example-follow-link" to="/examples?view=chat">Have a question about what you read?<span>Explore a cited explanation<Icon name="chevron" size={14} /></span></Link></section>}
          {view === 'note' && <Note note={session.note} storageAvailable={storageAvailable} onChange={note => setSession(previous => ({ ...previous, note }))} />}
          {view === 'document' && <SampleDocument page={page} onPage={n => setParams({ view: 'document', page: String(n) })} />}
          {view === 'cards' && <SampleDeck />}
          {view === 'quiz' && <Quiz quiz={session.quiz} onChange={quiz => setSession(previous => ({ ...previous, quiz }))} />}
          {view === 'chat' && <SampleChat />}
        </Suspense>
      </div>
    </div>
    <p className="example-footnote">Your example edits and practice stay in this tab for up to 24 hours when storage is available. AI answers here are prepared examples. <Link to="/privacy#browser-storage">About browser storage<Icon name="chevron" size={12} /></Link></p>
    {resetOpen && <ExampleDialog title="Reset this example?" onClose={() => setResetOpen(false)}><p>This clears the note edits and quiz answers kept in this tab and restores the original sample. Your account and personal materials are unaffected.</p><div className="modal-actions"><button type="button" className="btn secondary" onClick={() => setResetOpen(false)}>Keep exploring</button><button type="button" className="btn primary" onClick={() => { reset(); setResetVersion(v => v + 1); setResetOpen(false); }}>Reset example</button></div></ExampleDialog>}
  </div>;
}
