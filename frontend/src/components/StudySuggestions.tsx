import {
  createContext,
  lazy,
  Suspense,
  useCallback,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useLocation } from "react-router-dom";
import { api, errorMessage } from "../services/api";
import { studyVisit } from "../services/studyActivity";
import type {
  DiscoverySession,
  DiscoveryPayload,
} from "../services/enrichment";
import { Icon } from "./Icon";
import "../styles/enrichment.css";
const Cards = lazy(() => import("../pages/learning/DiscoveryWidget"));
interface SuggestionsState {
  session: DiscoverySession | null;
  refresh: DiscoveryPayload["refresh"] | null;
  loading: boolean;
  busy: boolean;
  error: string;
  open: boolean;
  unread: boolean;
  setOpen: (value: boolean) => void;
  retry: () => Promise<void>;
  interact: (action: "reveal" | "next") => Promise<void>;
  quiz: (count: number) => Promise<string | null>;
  answer: (value: string) => Promise<void>;
  grade: () => Promise<void>;
  answerDraft: string;
  setAnswerDraft: (value: string) => void;
}
const SuggestionsContext = createContext<SuggestionsState | null>(null);
export function useStudySuggestions() {
  const value = useContext(SuggestionsContext);
  if (!value)
    throw new Error("Study suggestions need their workspace provider.");
  return value;
}
function canShow(path: string) {
  return (
    !/^\/(?:chat(?:\/|$)|notes\/(?:add|[a-f0-9]{24}\/edit)|learning\/attempts|study-tools\/(?:new|[a-f0-9]{24}(?:\/practice)?)|flashcards\/(?:quiz|new|edit))/.test(
      path,
    ) &&
    !document.activeElement?.closest(
      "input,textarea,[contenteditable=true],[role=dialog],dialog[open]",
    )
  );
}
export function StudySuggestionsProvider({
  userId,
  children,
}: {
  userId: string | undefined;
  children: ReactNode;
}) {
  const location = useLocation(),
    path = useRef(location.pathname),
    mounted = useRef(true),
    lock = useRef(false),
    epoch = useRef(0),
    controller = useRef<AbortController | null>(null),
    sessionRef = useRef<DiscoverySession | null>(null),
    pending = useRef<string | null>(null);
  const [session, setSession] = useState<DiscoverySession | null>(null),
    [refresh, setRefresh] = useState<DiscoveryPayload["refresh"] | null>(null),
    [loading, setLoading] = useState(true),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [open, setPanelOpen] = useState(false),
    [unread, setUnread] = useState(false),
    [draft, setDraft] = useState({ key: "", value: "" });
  const answerKey = session ? `${session._id}:${session.position}` : "";
  const answerDraft = draft.key === answerKey ? draft.value : "";
  const setAnswerDraft = (value: string) => setDraft({ key: answerKey, value });
  const seenKey = `classmate:suggestions-seen:${userId}`;
  const markSeen = useCallback(
    (id: string) => {
      try {
        sessionStorage.setItem(seenKey, id);
      } catch {
        /* In-memory notification state still works. */
      }
      setUnread(false);
      pending.current = null;
    },
    [seenKey],
  );
  const setOpen = useCallback(
    (value: boolean) => {
      setPanelOpen(value);
      if (sessionRef.current?.status === "ready")
        markSeen(sessionRef.current._id);
    },
    [markSeen],
  );
  const apply = useCallback(
    (payload: DiscoveryPayload) => {
      if (!mounted.current) return;
      const previous = sessionRef.current;
      sessionRef.current = payload.session;
      setSession(payload.session);
      if (payload.refresh) setRefresh(payload.refresh);
      const next = payload.session;
      if (
        next?.status === "ready" &&
        !next.completed &&
        (next._id !== previous?._id || previous?.status !== "ready")
      ) {
        let seen = false;
        try {
          seen = sessionStorage.getItem(seenKey) === next._id;
        } catch {
          /* Notification state lasts for this visit. */
        }
        if (!seen) {
          setUnread(true);
          pending.current = next._id;
          if (canShow(path.current)) {
            setPanelOpen(true);
            markSeen(next._id);
          }
        }
      }
    },
    [seenKey, markSeen],
  );
  const read = useCallback(async () => {
    if (!userId || lock.current || document.visibilityState === "hidden")
      return;
    lock.current = true;
    const generation = epoch.current,
      signal = controller.current?.signal;
    try {
      let payload = await api<DiscoveryPayload>("/learning/discovery", {
        signal,
      });
      if (generation !== epoch.current || signal?.aborted) return;
      apply(payload);
      setError("");
      if (payload.refresh?.eligible) {
        setBusy(true);
        payload = await api<DiscoveryPayload>("/learning/discovery/refresh", {
          method: "POST",
          body: {},
          signal,
        });
        if (generation !== epoch.current || signal?.aborted) return;
        apply(payload);
      }
    } catch (e) {
      if (mounted.current && generation === epoch.current && !signal?.aborted)
        setError(errorMessage(e));
    } finally {
      if (generation === epoch.current) {
        lock.current = false;
        if (mounted.current) {
          setLoading(false);
          setBusy(false);
        }
      }
    }
  }, [userId, apply]);
  useEffect(() => {
    epoch.current += 1;
    lock.current = false;
    mounted.current = true;
    controller.current = new AbortController();
    void read();
    return () => {
      mounted.current = false;
      epoch.current += 1;
      lock.current = false;
      controller.current?.abort();
    };
  }, [read]);
  useEffect(() => {
    path.current = location.pathname;
    if (pending.current && canShow(location.pathname)) {
      setPanelOpen(true);
      markSeen(pending.current);
    }
  }, [location.pathname, markSeen]);
  useEffect(() => {
    const interval =
      refresh?.status === "generating" ? 4000 : refresh?.pollMs || 30000;
    const timer = setInterval(() => void read(), interval);
    let queued: ReturnType<typeof setTimeout> | undefined;
    const activity = () => {
      if (queued) clearTimeout(queued);
      queued = setTimeout(() => void read(), 900);
    };
    const visible = () => {
      if (document.visibilityState === "visible") void read();
    };
    window.addEventListener("classmate:study-activity", activity);
    window.addEventListener("online", visible);
    document.addEventListener("visibilitychange", visible);
    return () => {
      clearInterval(timer);
      if (queued) clearTimeout(queued);
      window.removeEventListener("classmate:study-activity", activity);
      window.removeEventListener("online", visible);
      document.removeEventListener("visibilitychange", visible);
    };
  }, [read, refresh?.pollMs, refresh?.status]);
  async function operation<T>(call: () => Promise<T>): Promise<T | null> {
    if (lock.current) return null;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      return await call();
    } catch (e) {
      if (mounted.current) setError(errorMessage(e));
      return null;
    } finally {
      lock.current = false;
      if (mounted.current) setBusy(false);
    }
  }
  async function interact(action: "reveal" | "next") {
    const current = sessionRef.current;
    if (!current) return;
    await operation(async () => {
      const result = await api<DiscoveryPayload>(
        `/learning/discovery/${current._id}/interact`,
        {
          method: "POST",
          body: { action, position: current.position },
          signal: controller.current?.signal,
        },
      );
      apply(result);
      markSeen(current._id);
      if (result.session?.completed) setTimeout(() => void read(), 0);
    });
  }
  async function retry() {
    await operation(async () =>
      apply(
        await api<DiscoveryPayload>("/learning/discovery/refresh", {
          method: "POST",
          body: { retry: true },
          signal: controller.current?.signal,
        }),
      ),
    );
  }
  async function grade() {
    const current = sessionRef.current;
    if (!current) return;
    await operation(async () => apply(await api<DiscoveryPayload>(`/learning/discovery/${current._id}/assess`, {
      method: "POST", body: { position: current.position }, signal: controller.current?.signal,
    })));
  }
  async function answer(value: string) {
    const current = sessionRef.current;
    if (!current) return;
    await operation(async () => {
      try {
        apply(await api<DiscoveryPayload>(`/learning/discovery/${current._id}/answers`, {
          method: "POST", body: { position: current.position, answer: value }, signal: controller.current?.signal,
        }));
        setDraft({ key: "", value: "" });
        apply(await api<DiscoveryPayload>(`/learning/discovery/${current._id}/assess`, {
          method: "POST", body: { position: current.position }, signal: controller.current?.signal,
        }));
      } catch (e) {
        // A lost response or grading failure must not hide the answer that Express already saved.
        try { apply(await api<DiscoveryPayload>("/learning/discovery", { signal: controller.current?.signal })); } catch { /* Keep the typed draft and current error. */ }
        throw e;
      }
    });
  }
  async function quiz(count: number) {
    const current = sessionRef.current;
    if (!current) return null;
    return operation(async () => {
      const result = await api<{ artifact: { _id: string } }>(
        `/learning/discovery/${current._id}/quiz`,
        {
          method: "POST",
          body: { requestId: crypto.randomUUID(), count },
          signal: controller.current?.signal,
        },
      );
      setOpen(false);
      return result.artifact._id;
    });
  }
  return (
    <SuggestionsContext.Provider
      value={{
        session,
        refresh,
        loading,
        busy,
        error,
        open,
        unread,
        setOpen,
        retry,
        interact,
        quiz,
        answer,
        grade,
        answerDraft,
        setAnswerDraft,
      }}
    >
      {children}
    </SuggestionsContext.Provider>
  );
}
export function StudyActivityTracker() {
  const { pathname, search } = useLocation(),
    { refresh, open } = useStudySuggestions();
  useEffect(() => {
    const visit = studyVisit(pathname, search);
    if (!visit || open) return;
    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined,
      recorded = false;
    const schedule = () => {
      if (timer) clearTimeout(timer);
      if (document.visibilityState === "hidden" || !document.hasFocus()) return;
      timer = setTimeout(() => {
        if (recorded) return;
        void api<{ recorded: boolean }>("/learning/activity", {
          method: "POST",
          body: visit,
          signal: abort.signal,
        })
          .then((result) => {
            recorded = true;
            if (result.recorded)
              window.dispatchEvent(new Event("classmate:study-activity"));
          })
          .catch(() => {
            /* Reading remains available when activity tracking is offline. */
          });
      }, refresh?.dwellMs || 8000);
    };
    schedule();
    document.addEventListener("visibilitychange", schedule);
    window.addEventListener("focus", schedule);
    window.addEventListener("blur", schedule);
    return () => {
      if (timer) clearTimeout(timer);
      abort.abort();
      document.removeEventListener("visibilitychange", schedule);
      window.removeEventListener("focus", schedule);
      window.removeEventListener("blur", schedule);
    };
  }, [pathname, search, refresh?.dwellMs, open]);
  return null;
}
export function StudySuggestionsLauncher() {
  const state = useStudySuggestions(),
    button = useRef<HTMLButtonElement>(null),
    panel = useRef<HTMLElement>(null),
    id = useId();
  const panelOpen = state.open,
    setPanelOpen = state.setOpen;
  useEffect(() => {
    if (!panelOpen) return;
    const dismiss = (event: PointerEvent) => {
      if (
        !panel.current?.contains(event.target as Node) &&
        !button.current?.contains(event.target as Node)
      )
        setPanelOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        const inside = panel.current?.contains(document.activeElement);
        setPanelOpen(false);
        if (inside) button.current?.focus();
      }
    };
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("keydown", escape);
    };
  }, [panelOpen, setPanelOpen]);
  const remaining =
    state.session?.status === "ready" && !state.session.completed
      ? 3 - state.session.position
      : 0;
  return (
    <>
      <button
        ref={button}
        type="button"
        className="suggestions-launcher appearance-button"
        aria-label={
          state.unread
            ? "Study suggestions, three new questions"
            : "Study suggestions"
        }
        title="Questions from your recent study activity"
        aria-expanded={state.open}
        aria-controls={id}
        aria-haspopup="dialog"
        onClick={() => {
          const opening = !state.open;
          state.setOpen(opening);
          if (opening)
            setTimeout(
              () =>
                panel.current?.querySelector<HTMLElement>("button")?.focus(),
              0,
            );
        }}
      >
        <Icon name="cards" size={19} />
        {remaining > 0 && (
          <span className="suggestions-count" aria-hidden="true">
            {remaining}
          </span>
        )}
        {state.busy && <span className="sr-only">Preparing suggestions</span>}
      </button>
      {state.open && (
        <section
          id={id}
          ref={panel}
          className="study-suggestions-panel"
          role="dialog"
          aria-modal="false"
          aria-label="Study suggestions"
        >
          <button
            className="icon-button suggestions-close"
            type="button"
            aria-label="Close study suggestions"
            onClick={() => {
              state.setOpen(false);
              button.current?.focus();
            }}
          >
            <Icon name="close" size={18} />
          </button>
          <Suspense fallback={<p role="status">Opening your suggestions…</p>}>
            <Cards compact onDismiss={() => state.setOpen(false)} />
          </Suspense>
        </section>
      )}
    </>
  );
}
