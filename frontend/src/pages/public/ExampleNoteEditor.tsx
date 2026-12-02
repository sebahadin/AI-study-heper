import { useRef, useState } from 'react';
import { NoteToolbar, RichTextEditor, useNoteEditor } from '../../components/notes/RichTextEditor';
import { wordCount } from '../../components/notes/noteContent';
import type { ExampleNoteDraft } from './exampleSession';

export default function ExampleNoteEditor({ note, onChange }: { note: ExampleNoteDraft; onChange: (note: ExampleNoteDraft) => void }) {
  const [limit, setLimit] = useState('');
  const latest = useRef(note); latest.current = note;
  const editor = useNoteEditor(note, (contentHtml, content) => {
    if (content.length > 20000 || contentHtml.length > 60000) {
      setLimit('The example supports up to 20,000 characters. Your previous draft has been kept.');
      editor?.commands.setContent(latest.current.contentHtml, { emitUpdate: false });
      return;
    }
    setLimit(''); onChange({ ...latest.current, content, contentHtml });
  });
  return <>
    {editor && <NoteToolbar editor={editor} />}
    {limit && <p role="alert" className="error-message">{limit}</p>}
    <article className="note-paper" aria-label="Example note document"><div className="note-paper-kicker"><span>Search, step by step</span><span>Your temporary draft</span></div><label className="sr-only" htmlFor="example-note-title">Example note title</label><input id="example-note-title" className="note-title-input" maxLength={200} value={note.title} onChange={event => onChange({ ...latest.current, title: event.target.value })} /><RichTextEditor editor={editor} /><footer className="note-paper-footer"><span>{wordCount(note.content)} words</span><span>Your editable copy</span></footer></article>
  </>;
}
