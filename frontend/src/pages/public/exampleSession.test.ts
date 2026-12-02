import { beforeEach, describe, expect, it, vi } from 'vitest';
import { EXAMPLE_STORAGE_KEY, newExampleSession, readExampleNoteForImport, readExampleSession } from './exampleSession';
import { originalNote } from './exampleData';

beforeEach(() => sessionStorage.clear());
describe('isolated public example state', () => {
  it('does not hand an untouched or absent browser record into an account', () => {
    expect(readExampleNoteForImport()).toBeNull();
    expect(readExampleSession().note).toEqual(originalNote);
  });
  it('restores a bounded note and filters invalid quiz answers', () => {
    const session = newExampleSession();
    session.note.title = 'My own explanation';
    session.quiz.answers = { q1: 1, q2: 999, q3: 'incorrect type', q4: 'Sorting makes the order predictable.', q5: 'return -1', forged: 'other data' };
    sessionStorage.setItem(EXAMPLE_STORAGE_KEY, JSON.stringify(session));
    expect(readExampleNoteForImport()?.title).toBe('My own explanation');
    expect(readExampleSession().quiz.answers).toEqual({ q1: 1, q4: 'Sorting makes the order predictable.', q5: 'return -1' });
  });
  it.each(['not json', JSON.stringify({ version: 1 }), 'x'.repeat(120001)])('discards malformed or oversized state', raw => {
    sessionStorage.setItem(EXAMPLE_STORAGE_KEY, raw);
    expect(readExampleNoteForImport()).toBeNull();
    expect(readExampleSession().note).toEqual(originalNote);
  });
  it('expires old data without creating an account import', () => {
    const session = newExampleSession(); session.updatedAt = Date.now() - 25 * 3600000;
    session.note.title = 'Expired draft';
    sessionStorage.setItem(EXAMPLE_STORAGE_KEY, JSON.stringify(session));
    expect(readExampleNoteForImport()).toBeNull();
    expect(readExampleSession().note.title).toBe(originalNote.title);
  });
  it('keeps working when the browser blocks storage', () => {
    const read = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
    expect(readExampleSession().quiz.answers).toEqual({});
    expect(readExampleNoteForImport()).toBeNull();
    read.mockRestore();
  });
});
