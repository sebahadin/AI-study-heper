import { lazy, Suspense, type ReactNode } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { useAuth } from './auth/AuthProvider';
import { authLink } from './auth/destination';
import { PageErrorBoundary } from './components/PageErrorBoundary';
import { Loading, LoadError } from './components/Feedback';
import { PublicLayout } from './pages/public/PublicLayout';
import HomePage from './pages/public/HomePage';

const Layout = lazy(() => import('./components/Layout').then(m => ({ default: m.Layout })));
const AuthPage = lazy(() => import('./pages/auth/AuthPage').then(m => ({ default: m.AuthPage })));
const ExamplesPage = lazy(() => import('./pages/public/ExamplesPage'));
const HelpPage = lazy(() => import('./pages/public/InfoPages').then(m => ({ default: m.HelpPage })));
const PrivacyPage = lazy(() => import('./pages/public/InfoPages').then(m => ({ default: m.PrivacyPage })));
const TermsPage = lazy(() => import('./pages/public/InfoPages').then(m => ({ default: m.TermsPage })));
const NotFoundPage = lazy(() => import('./pages/public/InfoPages').then(m => ({ default: m.NotFoundPage })));
const HandwritingPage = lazy(() => import('./pages/notes/HandwritingPage'));
const BookDiscoveryPage = lazy(() => import('./pages/books/BookDiscoveryPage'));
const Dashboard = lazy(() => import('./pages/Dashboard').then(m => ({ default: m.Dashboard })));
const BookDetail = lazy(() => import('./pages/books/BookPages').then(m => ({ default: m.BookDetail })));
const BookEditor = lazy(() => import('./pages/books/BookPages').then(m => ({ default: m.BookEditor })));
const BookList = lazy(() => import('./pages/books/BookList').then(m => ({ default: m.BookList })));
const NoteList = lazy(() => import('./pages/notes/NoteList').then(m => ({ default: m.NoteList })));
const FlashcardEditor = lazy(() => import('./pages/flashcards/FlashcardPages').then(m => ({ default: m.FlashcardEditor })));
const FlashcardList = lazy(() => import('./pages/flashcards/FlashcardPages').then(m => ({ default: m.FlashcardList })));
const CourseList = lazy(() => import('./pages/courses/CoursePages').then(m => ({ default: m.CourseList })));
const CourseEditor = lazy(() => import('./pages/courses/CoursePages').then(m => ({ default: m.CourseEditor })));
const CourseDetail = lazy(() => import('./pages/courses/CoursePages').then(m => ({ default: m.CourseDetail })));
const QuizPage = lazy(() => import('./pages/flashcards/QuizPage').then(m => ({ default: m.QuizPage })));
const LearningPage = lazy(() => import('./pages/learning/LearningPage'));
const AttemptPractice = lazy(() => import('./pages/learning/AttemptPractice'));
const StudyTools = lazy(() => import('./pages/study-tools/StudyToolsPage'));
const StudyDetail = lazy(() => import('./pages/study-tools/StudyDetail'));
const StudyPractice = lazy(() => import('./pages/study-tools/StudyPractice'));
const StudyChat = lazy(() => import('./pages/chat/ChatPage'));
const NoteDetail = lazy(() => import('./pages/notes/NotePages').then(m => ({ default: m.NoteDetail })));
const NoteEditor = lazy(() => import('./pages/notes/NotePages').then(m => ({ default: m.NoteEditor })));
const DocumentLibrary = lazy(() => import('./pages/documents/DocumentLibrary').then(m => ({ default: m.DocumentLibrary })));
const DocumentUpload = lazy(() => import('./pages/documents/DocumentUpload').then(m => ({ default: m.DocumentUpload })));
const DocumentDetail = lazy(() => import('./pages/documents/DocumentDetail').then(m => ({ default: m.DocumentDetail })));

function page(children: ReactNode) { return <PageErrorBoundary><Suspense fallback={<Loading message="Opening this page…" />}>{children}</Suspense></PageErrorBoundary>; }

function WorkspaceRoute() {
  const { user, loading, error, refresh } = useAuth();
  const location = useLocation();
  if (loading) return <main className="boot-screen"><Loading message="Opening your workspace…" /></main>;
  if (error) return <main className="boot-screen"><LoadError message={error} retry={refresh} /><a className="btn secondary" href="/">Explore Classmate</a></main>;
  const destination = location.pathname + location.search + location.hash;
  return user ? page(<Layout />) : <Navigate to={authLink('login', destination)} replace state={{ from: destination }} />;
}

export default function App() {
  return <Routes>
    <Route element={<PublicLayout />}>
      <Route index element={<HomePage />} />
      <Route path="examples" element={page(<ExamplesPage />)} />
      <Route path="help" element={page(<HelpPage />)} />
      <Route path="privacy" element={page(<PrivacyPage />)} />
      <Route path="terms" element={page(<TermsPage />)} />
      <Route path="login" element={page(<AuthPage key="login" />)} />
      <Route path="register" element={page(<AuthPage key="register" register />)} />
      <Route path="*" element={page(<NotFoundPage />)} />
    </Route>
    <Route element={<WorkspaceRoute />}>
      <Route path="learning" element={page(<LearningPage />)} />
      <Route path="learning/attempts/:id" element={page(<AttemptPractice />)} />
      <Route path="study-tools" element={page(<StudyTools />)} />
      <Route path="study-tools/new" element={page(<StudyTools create />)} />
      <Route path="study-tools/:id" element={page(<StudyDetail />)} />
      <Route path="study-tools/:id/practice" element={page(<StudyPractice />)} />
      <Route path="chat" element={page(<StudyChat />)} />
      <Route path="chat/:id" element={page(<StudyChat />)} />
      <Route path="dashboard" element={page(<Dashboard />)} />
      <Route path="courses" element={page(<CourseList />)} />
      <Route path="courses/add" element={page(<CourseEditor />)} />
      <Route path="courses/:id/edit" element={page(<CourseEditor />)} />
      <Route path="courses/:id" element={page(<CourseDetail />)} />
      <Route path="books" element={page(<BookList />)} />
      <Route path="books/discover" element={page(<BookDiscoveryPage />)} />
      <Route path="books/add" element={page(<BookEditor />)} />
      <Route path="books/:id/edit" element={page(<BookEditor />)} />
      <Route path="books/:id" element={page(<BookDetail />)} />
      <Route path="documents" element={page(<DocumentLibrary />)} />
      <Route path="documents/upload" element={page(<DocumentUpload />)} />
      <Route path="documents/:id" element={page(<DocumentDetail />)} />
      <Route path="notes" element={page(<NoteList />)} />
      <Route path="notes/digitize" element={page(<HandwritingPage />)} />
      <Route path="notes/digitize/:id" element={page(<HandwritingPage />)} />
      <Route path="notes/add" element={page(<NoteEditor />)} />
      <Route path="notes/:id/edit" element={page(<NoteEditor />)} />
      <Route path="notes/:id" element={page(<NoteDetail />)} />
      <Route path="flashcards" element={<Navigate to="/flashcards/list" replace />} />
      <Route path="flashcards/list" element={page(<FlashcardList />)} />
      <Route path="flashcards/new" element={page(<FlashcardEditor />)} />
      <Route path="flashcards/edit/:id" element={page(<FlashcardEditor />)} />
      <Route path="flashcards/quiz" element={page(<QuizPage />)} />
    </Route>
  </Routes>;
}
