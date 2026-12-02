import { Link } from "react-router-dom";
import { useResource } from "../../hooks/useResource";
import { Icon } from "../../components/Icon";
export function BookSummaryPanel({ bookId }: { bookId: string }) {
  const { data, error, reload } = useResource<{
    summaries: { _id: string; title: string; origin: string; href: string }[];
  }>(`/books/${bookId}/summaries`);
  return (
    <section className="panel book-summary-panel">
      <header className="panel-heading">
        <div>
          <span className="eyebrow">The ideas you want to keep</span>
          <h3>Your book summaries</h3>
        </div>
        <Icon name="note" size={22} />
      </header>
      <p>
        Put the main ideas in your own words, or review an AI draft grounded in
        the notes and PDFs linked to this book.
      </p>
      <div className="actions">
        <Link
          className="btn primary"
          to={`/notes/add?book=${bookId}&summary=1`}
        >
          Write my summary
        </Link>
        <Link
          className="btn secondary"
          to={`/study-tools/new?book=${bookId}&kind=summary`}
        >
          Generate a summary
        </Link>
      </div>
      {error ? (
        <p role="alert">
          {error}
          <button className="text-link" onClick={reload}>
            Retry summaries
          </button>
        </p>
      ) : data?.summaries?.length ? (
        <ul>
          {data.summaries.map((s) => (
            <li key={s._id}>
              <Link to={s.href}>{s.title}</Link>
              <small> · {s.origin}</small>
            </li>
          ))}
        </ul>
      ) : (
        <p className="enrichment-muted">
          Saved summaries for this book will appear here.
        </p>
      )}
    </section>
  );
}
