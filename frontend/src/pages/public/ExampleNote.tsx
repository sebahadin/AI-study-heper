import { lazy, Suspense, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../../auth/AuthProvider';
import { authLink } from '../../auth/destination';
import { NoteDocument } from '../../components/notes/NoteDocument';
import { wordCount } from '../../components/notes/noteContent';
import { Icon } from '../../components/Icon';
import type { ExampleNoteDraft } from './exampleSession';
import '../../styles/notes.css';

const ExampleNoteEditor = lazy(() => import('./ExampleNoteEditor'));

export default function ExampleNote({ note, onChange, storageAvailable }: { note: ExampleNoteDraft; onChange: (note: ExampleNoteDraft) => void; storageAvailable: boolean }) {
  const { user } = useAuth();
  const [mode, setMode] = useState<'read' | 'edit'>('read');
  const [editorOpened, setEditorOpened] = useState(false);
  const keepPath = '/notes/add?from=example';
  const canKeep = storageAvailable && !!note.title.trim() && !!note.content.trim();
  return <div className="public-example-note">
    <div className="example-panel-heading"><div><p className="public-kicker">A thought, connected</p><h2>Your writing space</h2><p>Read first. Then make the explanation your own.</p></div><div className="note-mode-switch" role="group" aria-label="Example note mode"><button type="button" aria-pressed={mode === 'read'} onClick={() => setMode('read')}>Read</button><button type="button" aria-pressed={mode === 'edit'} onClick={() => { setEditorOpened(true); setMode('edit'); }}>Edit</button></div></div>
    <div className="example-note-status"><Icon name="note" size={16} /><span>{storageAvailable ? 'Your copy · kept in this tab for up to 24 hours' : 'Your copy · available until you leave this page; browser storage is unavailable'}</span></div>
    <section className="note-workspace" aria-label="Example note workspace">
      {editorOpened && <div hidden={mode !== 'edit'}><Suspense fallback={<p className="example-loading" role="status">Opening your writing tools…</p>}><ExampleNoteEditor note={note} onChange={onChange} /></Suspense></div>}
      {mode === 'read' && <article className="note-paper" aria-label="Example note reading preview"><div className="note-paper-kicker"><span>Search, step by step</span><span>Reading mode</span></div><h3 className="note-document-title">{note.title || 'Untitled note'}</h3><NoteDocument content={note.content} contentHtml={note.contentHtml} /><footer className="note-paper-footer"><span>{wordCount(note.content)} words</span><span>Original Classmate sample · Your editable copy</span></footer></article>}
    </section>
    <div className="example-keep-note"><div><strong>A thought worth keeping?</strong><p>Bring this draft into your workspace. You’ll review it before choosing Save note.</p>{!canKeep && <small>{storageAvailable ? 'Add a title and some text to keep your note.' : 'Browser storage is unavailable. Copy your text before leaving this page.'}</small>}</div>{canKeep ? <Link className="btn primary" to={user ? keepPath : authLink('register', keepPath)}>Keep this note<Icon name="chevron" size={14} /></Link> : <button className="btn primary" disabled>Keep this note</button>}</div>
  </div>;
}
