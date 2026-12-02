import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useResource } from "../../hooks/useResource";
import { api, errorMessage } from "../../services/api";
import type { CatalogBook } from "../../services/enrichment";
import { CoursePicker } from "../../components/CourseFields";
import { PageHeader } from "../../components/PageElements";
import { Icon } from "../../components/Icon";
import "../../styles/enrichment.css";
export default function BookDiscoveryPage() {
  const [params] = useSearchParams(),
    navigate = useNavigate();
  const suggestions = useResource<{
    topics: { label: string; reason: string }[];
    selectedCourse: string | null;
  }>(
    `/book-discovery/suggestions${params.get("course") ? `?course=${encodeURIComponent(params.get("course")!)}` : ""}`,
  );
  const touched = useRef(false);
  const [query, setQuery] = useState(params.get("topic") || ""),
    [result, setResult] = useState<{
      query: string;
      books: CatalogBook[];
    } | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [selected, setSelected] = useState<CatalogBook | null>(null),
    [courses, setCourses] = useState<string[]>(
      params.get("course") ? [params.get("course")!] : [],
    ),
    [confirmed, setConfirmed] = useState(false);
  const live = useRef(true),
    dialog = useRef<HTMLDialogElement>(null),
    lock = useRef(false);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  useEffect(() => {
    if (
      suggestions.data?.selectedCourse &&
      !touched.current &&
      !params.get("topic")
    )
      setQuery(suggestions.data.selectedCourse.slice(0, 160));
  }, [suggestions.data?.selectedCourse, params]);
  useEffect(() => {
    if (selected) dialog.current?.showModal();
  }, [selected]);
  async function search(e: FormEvent) {
    e.preventDefault();
    if (lock.current || !query.trim()) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      const r = await api<{ query: string; books: CatalogBook[] }>(
        `/book-discovery?q=${encodeURIComponent(query.trim())}`,
      );
      if (live.current) setResult(r);
    } catch (e) {
      if (live.current) setError(errorMessage(e));
    } finally {
      lock.current = false;
      if (live.current) setBusy(false);
    }
  }
  async function save() {
    if (lock.current || !selected || !result || !confirmed) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      const r = await api<{ book: { _id: string } }>("/book-discovery/save", {
        method: "POST",
        body: { query: result.query, key: selected.key, confirmed, courses },
      });
      navigate(`/books/${r.book._id}`);
    } catch (e) {
      if (live.current) setError(errorMessage(e));
    } finally {
      lock.current = false;
      if (live.current) setBusy(false);
    }
  }
  return (
    <>
      <PageHeader
        eyebrow="Find your next useful read"
        title="Follow your curiosity"
        description="Explore books by course topic, a question you’re studying, or an interest. Titles and authors come from Open Library’s catalog."
      />
      <Link className="text-link" to="/books">
        ← Your library
      </Link>
      <form className="catalog-search panel" onSubmit={search}>
        <label htmlFor="catalog-query">
          What would you like to understand?
        </label>
        <div>
          <input
            id="catalog-query"
            type="search"
            maxLength={160}
            value={query}
            onChange={(e) => {
              touched.current = true;
              setQuery(e.target.value);
            }}
            placeholder="For example, introductory molecular biology"
          />
          <button className="btn primary" disabled={busy || !query.trim()}>
            <Icon name="search" size={18} />
            {busy ? "Checking the catalog…" : "Discover books"}
          </button>
        </div>
        <p className="enrichment-muted">
          Only this search phrase is sent to Open Library. Your notes, PDFs and
          chat history stay out of the catalog request. Adding a book creates a
          library entry; it does not obtain its full text.
        </p>
      </form>
      {!!suggestions.data?.topics?.length && (
        <section
          className="catalog-topic-suggestions"
          aria-label="Ideas from your study space"
        >
          <span className="eyebrow">Follow an idea from your study space</span>
          <div>
            {suggestions.data.topics.map((t) => (
              <button
                className="catalog-topic-chip"
                key={t.label}
                type="button"
                onClick={() => {
                  touched.current = true;
                  setQuery(t.label);
                }}
              >
                <strong>{t.label}</strong>
                <small>{t.reason}</small>
              </button>
            ))}
          </div>
          <p className="enrichment-muted">
            Choose an idea to fill the search box. Search the catalog only when
            you’re ready.
          </p>
        </section>
      )}
      {error && !selected && <p role="alert">{error}</p>}
      {result && (
        <section className="catalog-results" aria-live="polite">
          <h2>
            {result.books.length
              ? `Reading ideas for “${result.query}”`
              : "No verified matches for that phrase."}
          </h2>
          {!result.books.length && (
            <p>
              Try a broader subject or a specific title. Results without a title
              and author are excluded.
            </p>
          )}
          <div className="catalog-grid">
            {result.books.map((b, i) => (
              <article className="catalog-book" key={b.key}>
                <div
                  className={`catalog-spine catalog-spine--${i % 3}`}
                  aria-hidden="true"
                >
                  <Icon name="book" size={35} />
                </div>
                <div>
                  <span className="eyebrow">Catalog checked · {b.source}</span>
                  <h3>{b.title}</h3>
                  <p>
                    {b.authors.join(", ")}
                    {b.year ? ` · ${b.year}` : ""}
                  </p>
                  <p>{b.reason}</p>
                  <small>
                    {b.verification} Checked{" "}
                    {new Date(b.checkedAt).toLocaleDateString()}.
                  </small>
                  <div className="actions">
                    <button
                      className="btn primary small"
                      onClick={() => {
                        setSelected(b);
                        setConfirmed(false);
                        setError("");
                      }}
                    >
                      Review & add
                    </button>
                    <a
                      className="text-link"
                      href={b.href}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      View catalog record
                      <span className="sr-only"> (new tab)</span>
                    </a>
                  </div>
                </div>
              </article>
            ))}
          </div>
        </section>
      )}
      {selected && (
        <dialog
          ref={dialog}
          className="catalog-confirm-dialog"
          aria-labelledby="catalog-confirm-title"
          onCancel={(e) => {
            if (busy) e.preventDefault();
            else setSelected(null);
          }}
          onClose={() => {
            if (!busy) setSelected(null);
          }}
        >
          <h2 id="catalog-confirm-title">Add this book to your library?</h2>
          <h3>{selected.title}</h3>
          <p>{selected.authors.join(", ")}</p>
          <p>{selected.reason}</p>
          <CoursePicker
            selected={courses}
            onChange={setCourses}
            disabled={busy}
          />
          <label className="scan-confirm">
            <input
              type="checkbox"
              checked={confirmed}
              disabled={busy}
              onChange={(e) => setConfirmed(e.target.checked)}
            />
            <span>
              I reviewed this catalog entry and want to add it to my library.
            </span>
          </label>
          {error && <p role="alert">{error}</p>}
          <div className="actions">
            <button
              className="btn secondary"
              disabled={busy}
              onClick={() => setSelected(null)}
            >
              Cancel
            </button>
            <button
              className="btn primary"
              disabled={busy || !confirmed}
              onClick={() => void save()}
            >
              {busy ? "Adding…" : "Confirm & add book"}
            </button>
          </div>
        </dialog>
      )}
    </>
  );
}
