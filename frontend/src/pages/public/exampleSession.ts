import { useEffect, useState } from 'react';
import { originalNote, exampleQuestions } from './exampleData';

export const EXAMPLE_STORAGE_KEY = 'classmate:public-example:v1';
const MAX_AGE = 24 * 60 * 60 * 1000;
export type ExampleNoteDraft = { title: string; content: string; contentHtml: string };
export type ExampleQuizState = { position: number; answers: Record<string, string | number>; reviewed: string[]; revealed: string[]; finished: boolean };
export type ExampleSession = { version: 1; updatedAt: number; note: ExampleNoteDraft; quiz: ExampleQuizState };
export function emptyQuiz(): ExampleQuizState { return { position: 0, answers: {}, reviewed: [], revealed: [], finished: false }; }
export function newExampleSession(): ExampleSession { return { version: 1, updatedAt: Date.now(), note: { ...originalNote }, quiz: emptyQuiz() }; }

export function readExampleSession(): ExampleSession {
  try {
    const raw = sessionStorage.getItem(EXAMPLE_STORAGE_KEY);
    if (!raw || raw.length > 120000) return newExampleSession();
    const value = JSON.parse(raw);
    const note = value?.note;
    if (value.version !== 1 || !Number.isFinite(value.updatedAt) || value.updatedAt > Date.now() + 60000 || Date.now() - value.updatedAt > MAX_AGE ||
      typeof note?.title !== 'string' || note.title.length > 200 || typeof note.content !== 'string' || note.content.length > 20000 || typeof note.contentHtml !== 'string' || note.contentHtml.length > 60000) return newExampleSession();
    const quiz = value.quiz;
    const ids = new Set(exampleQuestions.map(q => q.id));
    if (!quiz || !Number.isInteger(quiz.position) || quiz.position < 0 || quiz.position >= exampleQuestions.length || typeof quiz.finished !== 'boolean' ||
      !Array.isArray(quiz.reviewed) || !Array.isArray(quiz.revealed) || quiz.reviewed.length > 5 || quiz.revealed.length > 5 ||
      !quiz.reviewed.every((id: unknown) => typeof id === 'string' && ids.has(id)) || !quiz.revealed.every((id: unknown) => typeof id === 'string' && ids.has(id)) ||
      !quiz.answers || typeof quiz.answers !== 'object' || Array.isArray(quiz.answers)) return newExampleSession();
    const answers: Record<string, string | number> = {};
    for (const q of exampleQuestions) {
      const answer = quiz.answers[q.id];
      if (q.kind === 'choice' && Number.isInteger(answer) && answer >= 0 && answer < (q.options?.length || 0)) answers[q.id] = answer;
      if (q.kind !== 'choice' && typeof answer === 'string' && answer.length <= 12000) answers[q.id] = answer;
    }
    return { version: 1, updatedAt: value.updatedAt, note: { title: note.title, content: note.content, contentHtml: note.contentHtml },
      quiz: { position: quiz.position, answers, reviewed: [...new Set<string>(quiz.reviewed)], revealed: [...new Set<string>(quiz.revealed)], finished: quiz.finished } };
  } catch { return newExampleSession(); }
}

export function useExampleSession() {
  const [session, setSession] = useState(readExampleSession);
  const [storageAvailable, setStorageAvailable] = useState(true);
  useEffect(() => {
    try { sessionStorage.setItem(EXAMPLE_STORAGE_KEY, JSON.stringify({ ...session, updatedAt: Date.now() })); setStorageAvailable(true); }
    catch { setStorageAvailable(false); }
  }, [session]);
  function reset() {
    try { sessionStorage.removeItem(EXAMPLE_STORAGE_KEY); } catch { /* In-memory reset still works. */ }
    setSession(newExampleSession());
  }
  return { session, setSession, storageAvailable, reset };
}

// Only an existing, unexpired note can be handed into the authenticated editor.
export function readExampleNoteForImport(): ExampleNoteDraft | null {
  try {
    const raw = sessionStorage.getItem(EXAMPLE_STORAGE_KEY);
    if (!raw || raw.length > 120000) return null;
    const value = JSON.parse(raw), note = value?.note;
    if (value.version !== 1 || !Number.isFinite(value.updatedAt) || value.updatedAt > Date.now() + 60000 || Date.now() - value.updatedAt > MAX_AGE ||
      typeof note?.title !== 'string' || !note.title.trim() || note.title.length > 200 || typeof note.content !== 'string' || !note.content.trim() || note.content.length > 20000 || typeof note.contentHtml !== 'string' || note.contentHtml.length > 60000) return null;
    return { title: note.title, content: note.content, contentHtml: note.contentHtml };
  } catch { return null; }
}
