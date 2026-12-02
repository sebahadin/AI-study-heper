// Build-time rendering only. No private routes, user state or provider calls.
import { renderToString } from 'react-dom/server';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { AuthProvider } from './auth/AuthProvider';
import { PublicLayout, pageMeta } from './pages/public/PublicLayout';
import HomePage from './pages/public/HomePage';
import ExamplesPage from './pages/public/ExamplesPage';
import { HelpPage, PrivacyPage, TermsPage } from './pages/public/InfoPages';

const pages = { '/': HomePage, '/examples': ExamplesPage, '/help': HelpPage, '/privacy': PrivacyPage, '/terms': TermsPage };
export function renderPublic(pathname: keyof typeof pages) {
  const Page = pages[pathname];
  return { title: pageMeta[pathname][0], description: pageMeta[pathname][1], body: renderToString(
    <MemoryRouter initialEntries={[pathname]}><AuthProvider><Routes><Route element={<PublicLayout />}><Route path={pathname} element={<Page />} /></Route></Routes></AuthProvider></MemoryRouter>,
  ) };
}
