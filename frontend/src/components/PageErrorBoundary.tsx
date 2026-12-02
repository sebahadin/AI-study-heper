import { Component, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';

class Boundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    if (!this.state.failed) return this.props.children;
    return <section className="public-container public-not-found" role="alert"><p className="public-kicker">A small interruption</p><h1>This page couldn’t open.</h1><p>Check your connection and reload. Your saved workspace materials are still in your account.</p><button type="button" className="btn primary" onClick={() => window.location.reload()}>Reload page</button><Link className="btn secondary" to="/">Back to Classmate</Link></section>;
  }
}

export function PageErrorBoundary({ children }: { children: ReactNode }) {
  const location = useLocation();
  return <Boundary key={location.pathname.startsWith('/chat') ? 'study-chat' : location.pathname}>{children}</Boundary>;
}
