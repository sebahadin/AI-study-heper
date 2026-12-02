import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { AuthProvider } from '../../auth/AuthProvider';
import App from '../../App';
import { EXAMPLE_STORAGE_KEY, newExampleSession } from './exampleSession';

beforeAll(() => {
  HTMLElement.prototype.scrollIntoView = vi.fn();
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); this.dispatchEvent(new Event('close')); };
});
beforeEach(() => {
  localStorage.clear(); sessionStorage.clear();
  vi.stubGlobal('scrollTo', vi.fn());
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 401 })));
});
function Location() { const location = useLocation(); return <output data-testid="location">{location.pathname + location.search}</output>; }
function mount(path = '/') { return render(<MemoryRouter initialEntries={[path]}><AuthProvider><App /><Location /></AuthProvider></MemoryRouter>); }
const account = { _id: 'a'.repeat(24), username: 'newstudent', email: 'student@example.com' };

describe('the public product experience', () => {
  it('renders immediately while session restoration is unresolved', () => {
    vi.mocked(fetch).mockImplementation(() => new Promise(() => {}));
    mount();
    expect(screen.getByRole('heading', { name: /Make room for/ })).toBeVisible();
    expect(within(screen.getByRole('main')).getByRole('link', { name: 'Explore an example' })).toHaveAttribute('href', '/examples');
    expect(screen.queryByText('Opening your workspace…')).toBeNull();
  });
  it.each(['desktop', 'mobile'])('logs out from the signed-in public %s navigation', async navigation => {
    vi.mocked(fetch).mockImplementation(async input => String(input) === '/api/auth/logout'
      ? new Response(null, { status: 204 }) : new Response(JSON.stringify({ user: account })));
    const user = userEvent.setup(); mount('/examples');
    await screen.findByRole('link', { name: 'Open workspace' });
    const header = within(screen.getByRole('banner', { name: 'Classmate navigation' }));
    if (navigation === 'mobile') {
      await user.click(screen.getByLabelText('Navigation menu'));
      await user.click(within(screen.getByRole('navigation', { name: 'Mobile public navigation' })).getByRole('button', { name: 'Log out' }));
    } else {
      await user.click(header.getAllByRole('button', { name: 'Log out' })[0]);
    }
    expect(await screen.findByRole('link', { name: 'Get started' })).toBeVisible();
    expect(screen.queryByRole('link', { name: 'Open workspace' })).toBeNull();
    expect(screen.getByTestId('location')).toHaveTextContent('/examples');
    expect(fetch).toHaveBeenCalledWith('/api/auth/logout', expect.objectContaining({ method: 'POST', credentials: 'same-origin' }));
  });
  it('keeps the session visible after a failed logout and allows retry', async () => {
    let logoutCalls = 0;
    vi.mocked(fetch).mockImplementation(async input => {
      if (String(input) !== '/api/auth/logout') return new Response(JSON.stringify({ user: account }));
      logoutCalls++;
      return logoutCalls === 1 ? new Response(JSON.stringify({ error: 'Logout is temporarily unavailable. Please retry.' }), { status: 503 }) : new Response(null, { status: 204 });
    });
    const user = userEvent.setup(); mount();
    await screen.findByRole('link', { name: 'Open workspace' });
    const logoutButton = within(screen.getByRole('banner', { name: 'Classmate navigation' })).getAllByRole('button', { name: 'Log out' })[0];
    await user.click(logoutButton);
    expect(await screen.findByRole('alert')).toHaveTextContent('Logout is temporarily unavailable. Please retry.');
    expect(screen.getByRole('link', { name: 'Open workspace' })).toBeVisible();
    expect(logoutButton).toBeEnabled();
    await user.click(logoutButton);
    expect(await screen.findByRole('link', { name: 'Get started' })).toBeVisible();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(logoutCalls).toBe(2);
  });
  it('keeps public pages usable when authentication is unavailable', async () => {
    vi.mocked(fetch).mockRejectedValue(new Error('offline'));
    const user = userEvent.setup(); mount();
    await user.click(within(screen.getByRole('main')).getByRole('link', { name: 'Explore an example' }));
    expect(await screen.findByRole('heading', { name: /Follow an idea/ })).toBeVisible();
    expect(screen.getByRole('navigation', { name: 'Sample study space' })).toBeVisible();
  });
  it('opens connected reading and keeps unknown example views within the sample', async () => {
    const user = userEvent.setup(); mount('/examples?view=unknown');
    await screen.findByRole('heading', { name: 'Data structures & algorithms', level: 2 });
    await user.click(screen.getByRole('link', { name: 'Open Search, step by step' }));
    expect(await screen.findByRole('heading', { name: 'Search, step by step' })).toBeVisible();
    await user.click(screen.getByRole('link', { name: /Linked note Binary search/ }));
    expect(await screen.findByRole('heading', { name: 'Your writing space' })).toBeVisible();
    expect(vi.mocked(fetch).mock.calls.every(([url]) => url === '/api/auth/me')).toBe(true);
  });
  it('edits a temporary note, preserves it between views, and sends no library writes', async () => {
    const user = userEvent.setup(); mount('/examples?view=note');
    await screen.findByRole('heading', { name: 'Your writing space' });
    await user.click(screen.getByRole('button', { name: 'Edit' }));
    const title = await screen.findByLabelText('Example note title');
    await user.clear(title); await user.type(title, 'My explanation of binary search');
    await user.click(screen.getByRole('button', { name: 'Read' }));
    expect(screen.getByRole('heading', { name: 'My explanation of binary search' })).toBeVisible();
    expect(JSON.parse(sessionStorage.getItem(EXAMPLE_STORAGE_KEY) || '{}').note.title).toBe('My explanation of binary search');
    expect(screen.getByRole('link', { name: 'Keep this note' })).toHaveAttribute('href', '/register?next=%2Fnotes%2Fadd%3Ffrom%3Dexample');
    expect(vi.mocked(fetch).mock.calls.every(([, init]) => !init?.method || init.method === 'GET')).toBe(true);
  });
  it('flips real cards and returns the next card to its question face', async () => {
    const user = userEvent.setup(); mount('/examples?view=cards');
    const flip = await screen.findByRole('button', { name: /^Reveal answer:/ });
    await user.click(flip);
    expect(screen.getByRole('region', { name: 'Correct answer' })).toHaveTextContent('The values must be sorted');
    await user.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByRole('button', { name: /^Reveal answer:/ })).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByText('Card 2 of 4')).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Shuffle' }));
    expect(screen.getByText('Card 1 of 4 · Shuffled')).toBeVisible();
  });
  it('checks a choice answer, preserves it on reload, and distinguishes revealed answers', async () => {
    const user = userEvent.setup(); const mounted = mount('/examples?view=quiz');
    await screen.findByRole('heading', { name: 'Question 1 of 5' });
    await user.click(screen.getByRole('radio', { name: /A list sorted/ }));
    await user.click(screen.getByRole('button', { name: 'Check answer' }));
    expect(screen.getByRole('region', { name: 'Answer feedback' })).toHaveTextContent('That’s right.');
    mounted.unmount(); mount('/examples?view=quiz');
    expect(await screen.findByRole('region', { name: 'Answer feedback' })).toHaveTextContent('That’s right.');
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await user.click(screen.getByRole('button', { name: 'Reveal reference instead' }));
    expect(screen.getByRole('region', { name: 'Answer feedback' })).toHaveTextContent('Reference revealed');
    expect(JSON.parse(sessionStorage.getItem(EXAMPLE_STORAGE_KEY) || '{}').quiz.revealed).toContain('q2');
  });
  it('offers written self-review with a rubric and no AI grading claim', async () => {
    const session = newExampleSession(); session.quiz.position = 3;
    sessionStorage.setItem(EXAMPLE_STORAGE_KEY, JSON.stringify(session));
    const user = userEvent.setup(); mount('/examples?view=quiz');
    await screen.findByRole('heading', { name: 'Question 4 of 5' });
    await user.type(screen.getByRole('textbox', { name: 'Your explanation' }), 'Sorting makes it safe to discard the smaller half.');
    await user.click(screen.getByRole('button', { name: 'Compare with reference' }));
    expect(screen.getByRole('group', { name: 'Self-review checklist · no AI grade' })).toBeVisible();
    expect(screen.getAllByRole('checkbox')).toHaveLength(2);
    expect(vi.mocked(fetch).mock.calls.every(([url]) => url === '/api/auth/me')).toBe(true);
  });
  it('opens the exact source page for a prepared answer and keeps AI examples clearly labeled', async () => {
    const user = userEvent.setup(); mount('/examples?view=chat');
    await screen.findByRole('heading', { name: 'Ask. Check. Understand.' });
    expect(screen.getByText('Prepared examples · No live AI')).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Walk me through finding 23.' }));
    await user.click(screen.getByRole('button', { name: 'Open citation 1 from Binary search field notes' }));
    const dialog = screen.getByRole('dialog', { name: 'Source 1 · PDF page 2' });
    expect(dialog).toHaveTextContent('The target is found at index 5');
    expect(within(dialog).getByRole('link', { name: 'Read the full sample page' })).toHaveAttribute('href', '/examples?view=document&page=2');
    await user.click(within(dialog).getByRole('button', { name: 'Close dialog' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });
  it('requires confirmation before resetting the browser example', async () => {
    const session = newExampleSession(); session.note.title = 'Keep my work';
    sessionStorage.setItem(EXAMPLE_STORAGE_KEY, JSON.stringify(session));
    const user = userEvent.setup(); mount('/examples?view=note');
    await screen.findByRole('heading', { name: 'Keep my work' });
    await user.click(screen.getByRole('button', { name: 'Reset example' }));
    let dialog = screen.getByRole('dialog', { name: 'Reset this example?' });
    await user.click(within(dialog).getByRole('button', { name: 'Keep exploring' }));
    expect(screen.getByRole('heading', { name: 'Keep my work' })).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Reset example' }));
    dialog = screen.getByRole('dialog', { name: 'Reset this example?' });
    await user.click(within(dialog).getByRole('button', { name: 'Reset example' }));
    expect(await screen.findByRole('heading', { name: 'Binary search, without the guesswork' })).toBeVisible();
    expect(JSON.parse(sessionStorage.getItem(EXAMPLE_STORAGE_KEY) || '{}').quiz.answers).toEqual({});
  });
  it.each([['/help', 'A little help finding your way.'], ['/privacy', 'Know what stays, and where it goes.'], ['/terms', 'A clear place to start.']])('opens %s without a session', async (path, title) => {
    mount(path); expect(await screen.findByRole('heading', { name: title })).toBeVisible();
    expect(screen.getByRole('navigation', { name: 'On this page' })).toBeVisible();
  });
  it('preserves a selected activity through registration, login, and explicit note saving', async () => {
    const session = newExampleSession(); session.note.title = 'A note I want to keep';
    sessionStorage.setItem(EXAMPLE_STORAGE_KEY, JSON.stringify(session));
    vi.mocked(fetch).mockImplementation(async input => {
      const path = String(input);
      if (path === '/api/auth/me') return new Response('{}', { status: 401 });
      if (path === '/api/auth/register') return new Response(JSON.stringify({ message: 'Account created. Please log in.' }), { status: 201 });
      if (path === '/api/auth/login') return new Response(JSON.stringify({ user: account }));
      return new Response(JSON.stringify({ books: [], courses: [], note: { _id: 'b'.repeat(24), title: 'Saved', content: 'My words', book: null } }));
    });
    const user = userEvent.setup(); mount('/examples?view=note');
    await user.click(await screen.findByRole('link', { name: 'Keep this note' }));
    await screen.findByRole('heading', { name: 'Create your account' });
    await user.click(within(screen.getByRole('banner', { name: 'Classmate navigation' })).getAllByRole('link', { name: 'Log in' })[0]);
    await screen.findByRole('heading', { name: 'Welcome back' });
    expect(screen.getByTestId('location')).toHaveTextContent('/login?next=%2Fnotes%2Fadd%3Ffrom%3Dexample');
    await user.click(screen.getByRole('link', { name: 'Register' }));
    await user.type(await screen.findByLabelText('Username'), 'newstudent');
    await user.type(screen.getByLabelText('Email'), 'student@example.com');
    await user.type(screen.getByLabelText('Password'), 'password123');
    await user.type(screen.getByLabelText('Confirm password'), 'password123');
    await user.click(screen.getByRole('button', { name: 'Create account' }));
    expect(await screen.findByRole('heading', { name: 'Welcome back' })).toBeVisible();
    expect(screen.getByTestId('location')).toHaveTextContent('/login?next=%2Fnotes%2Fadd%3Ffrom%3Dexample');
    await user.type(screen.getByLabelText('Username'), 'newstudent');
    await user.type(screen.getByLabelText('Password'), 'password123');
    await user.click(screen.getByRole('button', { name: 'Log in' }));
    expect(await screen.findByRole('textbox', { name: 'Note title' })).toHaveValue('A note I want to keep');
    expect(screen.getByText('Your example draft is ready to review.')).toBeVisible();
    expect(vi.mocked(fetch).mock.calls.some(([url, init]) => url === '/api/notes' && init?.method === 'POST')).toBe(false);
    await user.click(screen.getByRole('button', { name: 'Save note' }));
    const saved = vi.mocked(fetch).mock.calls.find(([url, init]) => url === '/api/notes' && init?.method === 'POST');
    expect(saved).toBeDefined(); expect(JSON.parse(String(saved?.[1]?.body)).title).toBe('A note I want to keep');
  });
  it('does not let a late session check overwrite a successful login', async () => {
    let resolveSession: (value: Response) => void = () => {};
    vi.mocked(fetch).mockImplementation(async input => {
      const path = String(input);
      if (path === '/api/auth/me') return new Promise<Response>(resolve => { resolveSession = resolve; });
      if (path === '/api/auth/login') return new Response(JSON.stringify({ user: account }));
      return new Response(JSON.stringify({ books: [], courses: [], notes: [], flashcardsCount: 0 }));
    });
    const user = userEvent.setup(); mount('/login');
    await user.type(await screen.findByLabelText('Username'), 'newstudent');
    await user.type(screen.getByLabelText('Password'), 'password123');
    await user.click(screen.getByRole('button', { name: 'Log in' }));
    expect(await screen.findByRole('heading', { name: 'Dashboard' })).toBeVisible();
    await act(async () => { resolveSession(new Response('{}', { status: 401 })); });
    expect(screen.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
  });
  it('sanitizes browser-restored sample HTML before displaying it', async () => {
    const session = newExampleSession(); session.note.contentHtml = '<p>Safe text</p><img src=x onerror=alert(1)><script>bad()</script>';
    sessionStorage.setItem(EXAMPLE_STORAGE_KEY, JSON.stringify(session));
    mount('/examples?view=note');
    const note = await screen.findByRole('article', { name: 'Example note reading preview' });
    expect(note).toHaveTextContent('Safe text');
    expect(note.querySelector('img, script')).toBeNull();
  });
});
