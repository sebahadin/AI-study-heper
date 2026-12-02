import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../../auth/AuthProvider';
import { Icon, type IconName } from '../../components/Icon';
import { BookCover } from '../../components/PageElements';
import { FlashcardFlip } from '../../components/FlashcardFlip';
import { exampleBook } from './exampleData';
import { Faq } from './Faq';

function StudyPreview() {
  const [view, setView] = useState<'note' | 'cards' | 'chat'>('note');
  return <div className="public-study-preview" aria-label="Interactive Classmate preview">
    <div className="preview-window-bar"><span className="preview-window-dots" aria-hidden="true"><i /><i /><i /></span><span>One course. Everything connected.</span><Icon name="connections" size={15} /></div>
    <div className="preview-course"><span className="preview-course-icon"><Icon name="courses" size={23} /></span><div><small>CS 101 · Sample course</small><h2>Data structures<br />& algorithms</h2></div><span className="preview-course-mark" aria-hidden="true">01</span></div>
    <div className="preview-study-space">
      <Link className="preview-book" to="/examples?view=book" aria-label="Open the sample book Search, step by step"><BookCover book={exampleBook} /><span>Open the book<Icon name="chevron" size={12} /></span></Link>
      <div className="preview-material">
        <div className="preview-controls" role="group" aria-label="Choose a product preview">{([{ id: 'note', label: 'Notes', icon: 'note' }, { id: 'cards', label: 'Cards', icon: 'cards' }, { id: 'chat', label: 'Ask', icon: 'spark' }] as const).map(item => <button key={item.id} type="button" aria-pressed={view === item.id} aria-controls="hero-material-preview" onClick={() => setView(item.id)}><Icon name={item.icon} size={14} />{item.label}</button>)}</div>
        <div className="preview-material-content" id="hero-material-preview" role="region" aria-label={`${view === 'note' ? 'Note' : view === 'cards' ? 'Flashcard' : 'Prepared answer'} preview`}>
          {view === 'note' ? <div className="preview-note"><small>From your reading</small><h3>Less guessing.<br />Keep the useful half.</h3><p>Binary search starts with a <mark>sorted list</mark>. Compare the middle, then narrow your focus.</p><div className="preview-note-rule" /><Link to="/examples?view=note">Follow this idea<Icon name="chevron" size={12} /></Link></div> : view === 'cards' ? <div className="preview-card"><FlashcardFlip card={{ question: 'Why does binary search need a sorted list?', options: ['Sorting lets us safely discard half of the remaining candidates.'], correctIndex: 0 }} /></div> : <div className="preview-chat"><span><Icon name="spark" size={15} />Prepared example</span><h3>Why is it so fast?</h3><p>Each comparison roughly halves the candidates. That gives O(log n) comparisons.</p><Link to="/examples?view=chat">Inspect the source <span>[1]</span></Link></div>}
        </div>
      </div>
    </div>
    <Link className="preview-next" to="/examples?view=quiz"><span className="preview-next-icon"><Icon name="play" size={19} /></span><span><strong>Put the idea into practice</strong><small>5 questions · choice, written & code</small></span><Icon name="chevron" size={16} /></Link>
    <span className="preview-caption"><span aria-hidden="true">↳</span> Real interactions. A little sample of your future workspace.</span>
  </div>;
}

const features: { id: string; icon: IconName; label: string; title: string; description: string; link: string; action: string }[] = [
  { id: 'organize', icon: 'connections', label: '01 / Organize', title: 'Give every idea a place.', description: 'Bring books, notes, PDFs and decks into your courses. Follow their connections instead of hunting through tabs.', link: '/examples?view=book', action: 'Explore the connections' },
  { id: 'understand', icon: 'spark', label: '02 / Understand', title: 'Ask. Then look closer.', description: 'Discuss selected materials with your study assistant. Open a citation to see the passage behind an explanation.', link: '/examples?view=chat', action: 'Inspect a cited answer' },
  { id: 'practice', icon: 'cards', label: '03 / Practice', title: 'Make it stick, your way.', description: 'Flip a card. Explain an idea. Write some code. Practice goes beyond recognizing the right answer.', link: '/examples?view=cards', action: 'Turn over a flashcard' },
  { id: 'review', icon: 'clock', label: '04 / Review', title: 'Know what to revisit.', description: 'Keep quiz attempts and resume unfinished practice. Use feedback and study suggestions to choose your next step.', link: '/examples?view=quiz', action: 'Try a short practice session' },
];

export default function HomePage() {
  const { user } = useAuth();
  return <>
    <section className="public-hero public-container">
      <div className="public-hero-copy"><p className="public-kicker"><span />A calmer way to study</p><h1>Make room for<br />your next<br /><em>aha moment.</em></h1><p className="public-hero-description">Your courses, books and ideas, connected.<br className="public-desktop-break" /> Understand your materials. Practice with purpose.<br className="public-desktop-break" /> Come back knowing where to begin.</p><div className="public-hero-actions"><Link className="btn primary public-button" to={user ? '/dashboard' : '/register'}>{user ? 'Open your workspace' : 'Start your workspace'}<Icon name="chevron" size={16} /></Link><Link className="public-text-action" to="/examples"><Icon name="play" size={19} />Explore an example</Link></div><p className="public-hero-footnote">Try the example without an account. No payment details at signup.</p></div>
      <StudyPreview />
    </section>
    <div className="public-principles public-container" aria-label="What makes Classmate useful"><span><Icon name="connections" size={18} />Materials that belong together</span><span><Icon name="file" size={18} />Sources you can actually open</span><span><Icon name="check" size={18} />Changes you review and approve</span></div>
    <section id="features" className="public-section public-container"><div className="public-section-heading"><div><p className="public-kicker">A connected study space</p><h2>Less scattered.<br /><em>More understood.</em></h2></div><p>From the first page to the next practice session,<br className="public-desktop-break" /> keep the thread of what you’re learning.</p></div><div className="public-features">{features.map(item => <article key={item.id} className={`public-feature public-feature--${item.id}`}><div className="public-feature-top"><span>{item.label}</span><Icon name={item.icon} size={25} /></div><h3>{item.title}</h3><p>{item.description}</p><Link to={item.link}>{item.action}<Icon name="chevron" size={14} /></Link><div className={`public-feature-art public-feature-art--${item.id}`} aria-hidden="true">{item.id === 'organize' ? <><i>Course</i><span /><i>Book</i><i>Notes</i><i>Practice</i></> : item.id === 'understand' ? <><span>“Keep the half that could<br />still contain your answer.”</span><i>Source · page 1 ↗</i></> : item.id === 'practice' ? <><i /><i /><span>One good question.<br /><b>A clearer connection.</b></span></> : <><span>Pick up where you left off</span><i /><i /><i /><b>Next: explain it in your own words ↗</b></>}</div></article>)}</div></section>
    <section id="how-it-works" className="public-process public-section"><div className="public-container"><div className="public-section-heading"><div><p className="public-kicker">Find your rhythm</p><h2>A little structure.<br /><em>A lot more possibility.</em></h2></div><Link className="public-text-action" to="/examples">Walk through an example<Icon name="chevron" size={15} /></Link></div><ol className="public-steps">{[
      ['Bring your materials', 'Add a course, a book, a note, or a short PDF. Give your reading a home.'],
      ['Follow your curiosity', 'Write a thought, ask a question, or explore connected materials.'],
      ['Try it from memory', 'Turn an idea into flashcards or a quiz. Review a draft before saving it.'],
      ['Come back with a plan', 'Resume your practice, review your results, and choose what to revisit.'],
    ].map(([title, description], i) => <li key={title}><span>0{i + 1}</span><h3>{title}</h3><p>{description}</p></li>)}</ol></div></section>
    <section className="public-example-invite public-container public-section"><div className="public-example-illustration" aria-hidden="true"><div className="public-sample-spine">CS 101</div><div><small>A small course. A real connection.</small><strong>One concept,<br /><em>many ways in.</em></strong><span><Icon name="note" />Read<Icon name="cards" />Recall<Icon name="play" />Practice</span></div></div><div><p className="public-kicker">A good place to begin</p><h2>Take an idea<br />for a little walk.</h2><p>Open our sample course. Read a note, flip a card, and see how an explanation connects back to its source. Nothing to install. No account needed.</p><Link className="btn secondary public-button" to="/examples">Explore the sample course<Icon name="chevron" size={15} /></Link><small>Original sample content · Browser-only practice · Prepared AI examples</small></div></section>
    <section className="public-faq-section public-container public-section"><div><p className="public-kicker">Before you begin</p><h2>A few good<br /><em>questions.</em></h2><Link className="public-text-action" to="/help">More answers in Help<Icon name="chevron" size={14} /></Link></div><Faq compact /></section>
    <section className="public-closing public-container"><p className="public-kicker">Your space to make progress</p><h2>Your next chapter<br /><em>starts with a little clarity.</em></h2><Link className="btn primary public-button" to={user ? '/dashboard' : '/register'}>{user ? 'Return to your workspace' : 'Make yourself a study space'}<Icon name="chevron" size={16} /></Link><p>Your materials. Your pace. A place to put it all together.</p></section>
  </>;
}
