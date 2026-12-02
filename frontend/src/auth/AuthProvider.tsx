import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { clearStudyDraftBackups } from '../services/studyDraftBackup';
import { api, ApiError, errorMessage } from '../services/api';
import type { User } from '../types';

interface AuthState {
  user: User | null;
  loading: boolean;
  error: string;
  refresh: () => void;
  login: (username: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
}
const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const requestVersion = useRef(0);
  const refresh = useCallback(() => setRevision((value) => value + 1), []);
  useEffect(() => {
    let active = true;
    const version = ++requestVersion.current;
    const current = () => active && requestVersion.current === version;
    setLoading(true);
    setError('');
    api<{ user: User }>('/auth/me')
      .then((data) => { if (current()) { setUser(data.user); } })
      .catch((reason) => {
        if (current()) {
          if(reason instanceof ApiError && reason.status===401)clearStudyDraftBackups();
          setUser(null);
          if (!(reason instanceof ApiError && reason.status === 401)) { setError(errorMessage(reason)); }
        }
      })
      .finally(() => { if (current()) { setLoading(false); } });
    return () => { active = false; };
  }, [revision]);
  useEffect(() => {
    const expire = () => { requestVersion.current++; clearStudyDraftBackups(); setUser(null); setLoading(false); setError(''); };
    window.addEventListener('classmate:unauthenticated', expire);
    return () => window.removeEventListener('classmate:unauthenticated', expire);
  }, []);
  async function login(username: string, password: string) {
    const data = await api<{ user: User }>('/auth/login', { method: 'POST', body: { username, password } });
    requestVersion.current++;
    setUser(data.user); setLoading(false); setError('');
  }
  async function logout() {
    try { await api<void>('/auth/logout', { method: 'POST' }); }
    catch (reason) { if (!(reason instanceof ApiError && reason.status === 401)) { throw reason; } }
    requestVersion.current++;
    clearStudyDraftBackups();
    setUser(null); setLoading(false); setError('');
  }
  return <AuthContext.Provider value={{ user, loading, error, refresh, login, logout }}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) { throw new Error('Authentication provider is missing.'); }
  return context;
}
