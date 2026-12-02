import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigationType } from 'react-router-dom';
import { useAuth } from '../../auth/AuthProvider';
import { authLink, safeDestination } from '../../auth/destination';
import { AppearanceDialog } from '../../components/AppearanceDialog';
import { Icon } from '../../components/Icon';
import { ErrorBanner } from '../../components/Feedback';
import { errorMessage } from '../../services/api';
import { useMotionPreference } from '../../hooks/useMotionPreference';
import { useThemePreference } from '../../theme/useThemePreference';
import { PROJECT_URL, SUPPORT_URL } from './site';
import '../../styles/public.css';

export const pageMeta: Record<string, [string, string]> = {
  '/': ['Classmate — Make room for your next aha moment', 'Connect your courses, books, notes and PDFs. Understand your materials with cited AI answers, then practice with flashcards and quizzes. Explore an interactive example without an account.'],
  '/examples': ['Explore Classmate — An interactive study example', 'Read a sample course, edit a temporary note, flip 3D flashcards, and try a five-question quiz. No account or live AI request required.'],
  '/help': ['Help & getting started — Classmate', 'Learn how courses, notes, PDF uploads, citations, quizzes and learning history work in Classmate. Find current limits and contact project support.'],
  '/privacy': ['Privacy — Classmate', 'How Classmate handles accounts, uploaded materials, browser storage, AI requests and study history.'],
  '/terms': ['Terms of use — Classmate', 'Understand acceptable use, study-material ownership, AI limitations and service availability in Classmate.'],
  '/login': ['Log in — Classmate', 'Log in to your personal Classmate study workspace.'],
  '/register': ['Create your account — Classmate', 'Create your Classmate account to organize materials, save notes, and practice.'],
};

export function PublicLayout() {
  const { user, logout } = useAuth();
  const theme = useThemePreference();
  const motion = useMotionPreference();
  const location = useLocation();
  const navigationType = useNavigationType();
  const authDestination = ['/login', '/register'].includes(location.pathname) ? safeDestination(location.state?.from || new URLSearchParams(location.search).get('next')) : '/dashboard';
  const loginTo = authLink('login', authDestination);
  const registerTo = authLink('register', authDestination);
  const [appearanceOpen, setAppearanceOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [logoutError, setLogoutError] = useState('');
  const logoutPending = useRef(false);
  const mobile = useRef<HTMLDetailsElement>(null);
  const main = useRef<HTMLElement>(null);
  const previousPath = useRef(location.pathname);

  useEffect(() => {
    const meta = pageMeta[location.pathname.replace(/\/+$/, '') || '/'] || ['Page not found — Classmate', 'Find your way back to Classmate.'];
    document.title = meta[0];
    document.querySelector('meta[name="description"]')?.setAttribute('content', meta[1]);
    document.querySelector('meta[property="og:title"]')?.setAttribute('content', meta[0]);
    document.querySelector('meta[property="og:description"]')?.setAttribute('content', meta[1]);
    if (mobile.current) mobile.current.open = false;
    if (previousPath.current !== location.pathname) {
      if (navigationType !== 'POP') window.scrollTo({ top: 0, behavior: 'instant' });
      main.current?.focus({ preventScroll: true });
      previousPath.current = location.pathname;
    }
    if (location.hash) {
      const frame = requestAnimationFrame(() => {
        document.getElementById(location.hash.slice(1))?.scrollIntoView({ behavior: 'instant', block: 'start' });
      });
      return () => cancelAnimationFrame(frame);
    }
  }, [location.pathname, location.hash, navigationType]);

  useEffect(() => {
    const dismiss = (event: PointerEvent) => {
      if (mobile.current?.open && !mobile.current.contains(event.target as Node)) mobile.current.open = false;
    };
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, []);

  async function signOut() {
    if (logoutPending.current) return;
    logoutPending.current = true;
    setLoggingOut(true); setLogoutError('');
    try {
      await logout();
      if (mobile.current) mobile.current.open = false;
      main.current?.focus({ preventScroll: true });
    } catch (reason) { setLogoutError(errorMessage(reason)); }
    finally { logoutPending.current = false; setLoggingOut(false); }
  }

  const links = <>
    <Link to="/#features">Features</Link><Link to="/#how-it-works">How it works</Link>
    <NavLink to="/examples">Examples</NavLink><NavLink to="/help">Help</NavLink>
  </>;
  return <div className={`public-site${motion.enabled ? '' : ' motion-reduced'}`}>
    <a className="skip-link" href="#public-main">Skip to content</a>
    <header className="public-header" aria-label="Classmate navigation">
      <Link to="/" className="brand" aria-label="Classmate home"><span className="brand-symbol"><Icon name="book" size={23} /></span><span>Classmate<span className="brand-dot">.</span></span></Link>
      <nav className="public-desktop-nav" aria-label="Public navigation">{links}</nav>
      <div className="public-header-actions">
        <button type="button" className="icon-button public-appearance" aria-label="Appearance" onClick={() => setAppearanceOpen(true)}><Icon name="palette" size={19} /></button>
        {user ? <><Link className="btn primary" to="/dashboard">Open workspace<Icon name="chevron" size={14} /></Link><button type="button" className="public-logout" aria-label="Log out" aria-busy={loggingOut} disabled={loggingOut} onClick={signOut}><Icon name="logout" size={16} /><span>{loggingOut ? 'Logging out…' : 'Log out'}</span></button></> : <><Link className="public-login" to={loginTo}>Log in</Link><Link className="btn primary" to={registerTo}>Get started<Icon name="chevron" size={14} /></Link></>}
        <details className="public-mobile-menu" ref={mobile} onKeyDown={event => { if (event.key === 'Escape' && mobile.current) { mobile.current.open = false; mobile.current.querySelector('summary')?.focus(); } }}>
          <summary aria-label="Navigation menu"><Icon name="menu" /></summary>
          <nav aria-label="Mobile public navigation">{links}{user ? <button type="button" aria-label="Log out" aria-busy={loggingOut} disabled={loggingOut} onClick={signOut}><Icon name="logout" size={17} />{loggingOut ? 'Logging out…' : 'Log out'}</button> : <Link to={loginTo}>Log in</Link>}</nav>
        </details>
      </div>
    </header>
    {logoutError && <div className="public-account-error"><ErrorBanner message={logoutError} /></div>}
    <main id="public-main" ref={main} tabIndex={-1}><Outlet /></main>
    <footer className="public-footer">
      <div className="public-footer-top"><div><Link to="/" className="brand"><Icon name="book" size={25} /><span>Classmate<span className="brand-dot">.</span></span></Link><p>A little clarity.<br />A little practice.<br />A little further, every day.</p></div>
        <nav aria-label="Product links"><strong>Find your focus</strong><Link to="/#features">Features</Link><Link to="/examples">Explore an example</Link><Link to={user ? '/dashboard' : registerTo}>{user ? 'Your workspace' : 'Create an account'}</Link></nav>
        <nav aria-label="Support links"><strong>Here to help</strong><Link to="/help">Help & getting started</Link><Link to="/help#contact">Contact</Link><a href={SUPPORT_URL} target="_blank" rel="noopener noreferrer">Report a problem ↗</a></nav>
        <nav aria-label="Project and policy links"><strong>The details</strong><Link to="/privacy">Privacy</Link><Link to="/terms">Terms of use</Link><a href={PROJECT_URL} target="_blank" rel="noopener noreferrer">Project on GitHub ↗</a></nav>
      </div>
      <div className="public-footer-bottom"><span>© {new Date().getFullYear()} Classmate. Made for curious minds.</span><button type="button" className="public-motion" role="switch" aria-label="Motion effects" aria-checked={motion.enabled} disabled={motion.systemReduced} title={motion.systemReduced ? 'Your device prefers reduced motion.' : undefined} onClick={motion.toggle}><Icon name="motion" size={16} />Motion effects<span>{motion.systemReduced ? 'Reduced by device' : motion.enabled ? 'On' : 'Off'}</span></button></div>
    </footer>
    {appearanceOpen && <AppearanceDialog value={theme.preference} onChange={theme.setPreference} onClose={() => setAppearanceOpen(false)} />}
  </div>;
}
