import { describe, expect, it } from 'vitest';
import { authLink, safeDestination } from './destination';

describe('authentication return destinations', () => {
  it.each([null, undefined, '', 'https://outside.example', '//outside.example', '/\\outside.example', '/login', '/register', '/notes/../login', '/notes/%5coutside', '/notes/%0aoutside', '/notes\n', '/internal/library', '/api/notes'])('rejects an external, recursive or malformed destination: %s', destination => {
    expect(safeDestination(destination)).toBe('/dashboard');
  });
  it.each(['/notes/add?from=example', '/chat?topic=binary%20search', '/courses/abc?tab=notes#reading', '/learning/attempts/123'])('keeps an internal workspace destination intact: %s', destination => {
    expect(safeDestination(destination)).toBe(destination);
    expect(new URL(authLink('register', destination), 'https://classmate.invalid').searchParams.get('next')).toBe(destination);
  });
});
