// Carry only internal workspace destinations through the complete auth flow.
function unsafePath(value: string) { return value.includes('\\') || Array.from(value).some(char => char.charCodeAt(0) <= 32); }

export function safeDestination(value: unknown, fallback = '/dashboard'): string {
  if (typeof value !== 'string' || value.length > 4096 || unsafePath(value)) return fallback;
  try {
    const url = new URL(value, 'https://classmate.invalid');
    if (!value.startsWith('/') || value.startsWith('//') || url.origin !== 'https://classmate.invalid') return fallback;
    if (!/^\/(dashboard|learning|chat|study-tools|courses|books|documents|notes|flashcards)(?:\/|$)/.test(url.pathname)) return fallback;
    if (unsafePath(decodeURIComponent(url.pathname))) return fallback;
    return url.pathname + url.search + url.hash;
  } catch { return fallback; }
}

export function authLink(kind: 'login' | 'register', destination = '/dashboard') {
  const target = safeDestination(destination);
  return `/${kind}${target === '/dashboard' ? '' : `?next=${encodeURIComponent(target)}`}`;
}
