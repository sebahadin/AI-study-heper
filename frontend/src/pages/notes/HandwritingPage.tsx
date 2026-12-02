import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  Link,
  useNavigate,
  useParams,
  useSearchParams,
} from "react-router-dom";
import { api, errorMessage } from "../../services/api";
import { uploadPdf, fileSize } from "../../services/documents";
import type { DocumentPolicy, DocumentOptions } from "../../types";
import type { HandwritingScan, ScanPage } from "../../services/enrichment";
import { useResource } from "../../hooks/useResource";
import { PageHeader } from "../../components/PageElements";
import { CoursePicker } from "../../components/CourseFields";
import { ConfirmDialog } from "../../components/DeleteButton";
import { Icon } from "../../components/Icon";
import "../../styles/enrichment.css";
type ScanIntent = {
  scan: HandwritingScan;
  upload: {
    url: string;
    headers: { "Content-Type": string };
    expiresAt: string;
  };
};
export default function HandwritingPage() {
  const { id } = useParams(),
    [params] = useSearchParams(),
    navigate = useNavigate();
  const policy = useResource<DocumentPolicy>("/handwriting/policy"),
    list = useResource<{ scans: HandwritingScan[] }>("/handwriting");
  const detail = useResource<{ scan: HandwritingScan }>(
    id ? `/handwriting/${id}` : null,
  );
  const [file, setFile] = useState<File | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [progress, setProgress] = useState(0),
    [phase, setPhase] = useState(""),
    [updated, setUpdated] = useState<HandwritingScan | null>(null),
    [remove, setRemove] = useState<HandwritingScan | null>(null);
  const lock = useRef(false),
    live = useRef(true),
    controller = useRef<AbortController | null>(null),
    pending = useRef<ScanIntent | null>(null),
    sent = useRef(false);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
      controller.current?.abort();
    };
  }, []);
  useEffect(() => {
    setUpdated(null);
    setError("");
  }, [id]);
  const scan = updated || detail.data?.scan;
  useEffect(() => {
    if (!scan || !["validating", "extracting"].includes(scan.status) || busy)
      return;
    const timer = setInterval(detail.reload, 4000);
    return () => clearInterval(timer);
  }, [scan, busy, detail.reload]);
  async function run(operation: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      await operation();
    } catch (e) {
      if (live.current) setError(errorMessage(e));
    } finally {
      lock.current = false;
      if (live.current) {
        setBusy(false);
        setPhase("");
      }
    }
  }
  async function upload(event: FormEvent) {
    event.preventDefault();
    if (!file || !policy.data) return;
    void run(async () => {
      if (
        file.size === 0 ||
        file.size > policy.data!.maxBytes ||
        !/\.(pdf|jpe?g|png|webp)$/i.test(file.name)
      )
        throw new Error(
          `Choose a PDF or photo up to ${fileSize(policy.data!.maxBytes)}.`,
        );
      const abort = new AbortController();
      controller.current = abort;
      if (!pending.current) {
        setPhase("Preparing private upload…");
        pending.current = await api<ScanIntent>("/handwriting/uploads", {
          method: "POST",
          body: { filename: file.name, byteCount: file.size },
          signal: abort.signal,
        });
      }
      if (!sent.current) {
        setPhase("Uploading your original…");
        await uploadPdf(
          { upload: { ...pending.current.upload, method: "PUT" } },
          file,
          abort.signal,
          (n) => {
            if (live.current) setProgress(n);
          },
        );
        sent.current = true;
      }
      setPhase("Checking your original…");
      const r = await api<{ scan: HandwritingScan }>(
        `/handwriting/${pending.current.scan._id}/complete`,
        { method: "POST", body: {}, signal: abort.signal },
      );
      pending.current = null;
      sent.current = false;
      if (live.current) {
        navigate(`/notes/digitize/${r.scan._id}`);
        list.reload();
      }
    });
  }
  function importPdf() {
    void run(async () => {
      setPhase("Preparing your saved PDF…");
      const r = await api<{ scan: HandwritingScan }>(
        "/handwriting/from-document",
        { method: "POST", body: { documentId: params.get("document") } },
      );
      navigate(`/notes/digitize/${r.scan._id}`, { replace: true });
    });
  }
  function extract() {
    if (!scan) return;
    void run(async () => {
      setPhase("Reading your pages and marking uncertain text…");
      const r = await api<{ scan: HandwritingScan }>(
        `/handwriting/${scan._id}/extract`,
        { method: "POST", body: {} },
      );
      if (live.current) setUpdated(r.scan);
    });
  }
  return (
    <>
      <PageHeader
        eyebrow="From paper to possibility"
        title="Bring your handwriting into Classmate"
        description="Keep your original, review the extracted words, and turn them into study material you can search and practice."
      />
      <Link className="text-link" to="/notes">
        ← Your notes
      </Link>
      {error && (
        <p className="study-error" role="alert">
          {error}
        </p>
      )}
      {busy && <p role="status">{phase || "Saving your changes…"}</p>}
      {id ? (
        detail.error ? (
          <p role="alert">
            {detail.error}
            <button className="text-link" onClick={detail.reload}>
              Reload
            </button>
          </p>
        ) : !scan ? (
          <p role="status">Opening your handwriting draft…</p>
        ) : (
          <>
            <div className="scan-original-bar">
              <span>
                <Icon name="file" size={18} />
                {scan.filename} · {scan.pageCount || "?"} pages
              </span>
              {!["awaiting_upload", "validating"].includes(scan.status) && (
                <a
                  className="btn secondary small"
                  href={`/api/handwriting/${scan._id}/file`}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Open original<span className="sr-only"> (new tab)</span>
                </a>
              )}
              <button
                className="text-link"
                disabled={busy}
                onClick={() => setRemove(scan)}
              >
                Remove original & draft
              </button>
            </div>
            {scan.error && <p role="alert">{scan.error}</p>}
            {scan.status === "saved" ? (
              <section className="scan-ready panel">
                <Icon name="check" size={32} />
                <h2>Your digital note is ready.</h2>
                <p>
                  The saved note will be indexed for chat, summaries, flashcards
                  and quizzes. Your original stays private.
                </p>
                <Link className="btn primary" to={`/notes/${scan.noteId}`}>
                  Open digital note
                </Link>
              </section>
            ) : ["draft", "saving"].includes(scan.status) ? (
              <ScanEditor
                key={`${scan._id}:${scan.revision}`}
                scan={scan}
                disabled={busy}
                onBusy={setBusy}
                onSaved={(noteId) => navigate(`/notes/${noteId}`)}
                onDraft={setUpdated}
              />
            ) : ["uploaded", "extracting"].includes(scan.status) ? (
              <section className="scan-ready panel">
                <Icon name="edit" size={34} />
                <h2>Your original is safely uploaded.</h2>
                <p>
                  AI will read these pages and prepare an editable
                  transcription. The images are sent to the configured AI
                  provider. Nothing becomes a note until you review and confirm
                  it.
                </p>
                <button
                  className="btn primary"
                  disabled={busy}
                  onClick={extract}
                >
                  {busy
                    ? "Reading your handwriting…"
                    : scan.status === "extracting"
                      ? "Check or retry transcription"
                      : "Convert to a digital draft"}
                </button>
                <p className="enrichment-muted">
                  Handwriting, equations and code can be misread. Check every
                  page against the original, including text that is not flagged.
                </p>
              </section>
            ) : (
              <section className="panel">
                <h2>Finish your upload</h2>
                <p>
                  If the original finished uploading, validate it again.
                  Otherwise return and choose the file again.
                </p>
                <button
                  className="btn primary"
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      const r = await api<{ scan: HandwritingScan }>(
                        `/handwriting/${scan._id}/complete`,
                        { method: "POST", body: {} },
                      );
                      setUpdated(r.scan);
                    })
                  }
                >
                  Check upload
                </button>
              </section>
            )}
            <Link className="text-link" to="/notes/digitize">
              All handwriting uploads
            </Link>
          </>
        )
      ) : (
        <>
          {params.get("document") && (
            <section className="panel">
              <h2>Use your existing PDF</h2>
              <p>
                Keep a separate original for this transcription so the digital
                draft remains available if the library PDF is later removed.
              </p>
              <button
                className="btn primary"
                disabled={busy}
                onClick={importPdf}
              >
                Prepare this PDF for transcription
              </button>
            </section>
          )}
          <form className="handwriting-upload panel" onSubmit={upload}>
            <span className="eyebrow">
              A clearer photo makes a better draft
            </span>
            <h2>Start with your original</h2>
            <p>
              PDF, JPEG, PNG or WebP · up to {policy.data?.maxPages ?? "…"}{" "}
              pages ·{" "}
              {policy.data ? fileSize(policy.data.maxBytes) : "checking limit…"}
            </p>
            {policy.error && (
              <p role="alert">
                {policy.error}
                <button
                  type="button"
                  className="text-link"
                  onClick={policy.reload}
                >
                  Retry upload settings
                </button>
              </p>
            )}
            <label className="scan-file-picker">
              Choose your handwritten notes
              <input
                type="file"
                accept="application/pdf,image/jpeg,image/png,image/webp"
                disabled={busy || !!pending.current}
                onChange={(e) => {
                  setFile(e.target.files?.[0] || null);
                  setError("");
                  setProgress(0);
                }}
              />
            </label>
            {file && (
              <p>
                {file.name} · {fileSize(file.size)}
              </p>
            )}
            {busy && progress > 0 && (
              <progress
                aria-label="Uploading handwritten original"
                max={100}
                value={progress}
              />
            )}
            <div className="actions">
              <button
                className="btn primary"
                disabled={busy || !file || !policy.data}
              >
                {busy
                  ? "Uploading…"
                  : pending.current
                    ? "Retry upload"
                    : "Upload privately"}
              </button>
              {pending.current && (
                <button
                  type="button"
                  className="text-link"
                  disabled={busy}
                  onClick={() => {
                    pending.current = null;
                    sent.current = false;
                    setFile(null);
                    setError("");
                  }}
                >
                  Choose another file
                </button>
              )}
            </div>
          </form>
          <section className="panel scan-history">
            <header className="panel-heading">
              <h2>Your originals & drafts</h2>
              <button className="text-link" onClick={list.reload}>
                Refresh
              </button>
            </header>
            {list.error ? (
              <p role="alert">{list.error}</p>
            ) : list.loading ? (
              <p role="status">Loading your drafts…</p>
            ) : list.data?.scans.length ? (
              <ul>
                {list.data.scans.map((s) => (
                  <li key={s._id}>
                    <Link to={`/notes/digitize/${s._id}`}>
                      <Icon name="note" size={21} />
                      <span>
                        <strong>{s.title}</strong>
                        <small>
                          {s.status === "saved"
                            ? "Digital note saved"
                            : s.status === "draft"
                              ? "Ready for your review"
                              : s.status.replaceAll("_", " ")}{" "}
                          · {s.filename}
                        </small>
                      </span>
                      <Icon name="chevron" size={17} />
                    </Link>
                    <button
                      className="text-link"
                      onClick={() => setRemove(s)}
                      aria-label={`Remove ${s.title}`}
                    >
                      Remove
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p>Your private handwriting uploads will appear here.</p>
            )}
          </section>
        </>
      )}
      {remove && (
        <ConfirmDialog
          title={remove.title}
          path={`/handwriting/${remove._id}`}
          description="This removes the uploaded original and transcription draft. A digital note you already saved will be kept."
          onClose={() => setRemove(null)}
          onDeleted={() => {
            list.reload();
            if (id) navigate("/notes/digitize");
          }}
        />
      )}
    </>
  );
}
function ScanEditor({
  scan,
  disabled,
  onBusy,
  onSaved,
  onDraft,
}: {
  scan: HandwritingScan;
  disabled: boolean;
  onBusy: (b: boolean) => void;
  onSaved: (id: string) => void;
  onDraft: (s: HandwritingScan) => void;
}) {
  const options = useResource<DocumentOptions>("/documents/options");
  const [title, setTitle] = useState(scan.title),
    [pages, setPages] = useState<ScanPage[]>(scan.pages),
    [checked, setChecked] = useState(false),
    [courses, setCourses] = useState<string[]>(scan.courses || []),
    [book, setBook] = useState(scan.book || ""),
    [error, setError] = useState("");
  const lock = useRef(false);
  const dirty =
    title !== scan.title ||
    JSON.stringify(pages) !== JSON.stringify(scan.pages) ||
    JSON.stringify(courses) !== JSON.stringify(scan.courses || []) ||
    book !== (scan.book || "");
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
  async function action(save: boolean) {
    if (lock.current) return;
    lock.current = true;
    onBusy(true);
    setError("");
    try {
      if (save) {
        const r = await api<{ noteId: string }>(
          `/handwriting/${scan._id}/save`,
          {
            method: "POST",
            body: {
              revision: scan.revision,
              title,
              pages: pages.map((p) => ({ number: p.number, text: p.text })),
              confirmed: checked,
              courses,
              book: book || null,
            },
          },
        );
        onSaved(r.noteId);
      } else {
        const r = await api<{ scan: HandwritingScan }>(
          `/handwriting/${scan._id}`,
          {
            method: "PATCH",
            body: {
              revision: scan.revision,
              title,
              courses,
              book: book || null,
              pages: pages.map((p) => ({ number: p.number, text: p.text })),
            },
          },
        );
        onDraft(r.scan);
      }
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      lock.current = false;
      onBusy(false);
    }
  }
  if (scan.status === "saving")
    return (
      <section className="panel">
        <h2>Finish saving your confirmed note</h2>
        <p>
          Your reviewed text was accepted. Continue the interrupted save without
          creating a second note.
        </p>
        <button
          className="btn primary"
          disabled={disabled}
          onClick={() => {
            if (lock.current) return;
            lock.current = true;
            onBusy(true);
            void api<{ noteId: string }>(`/handwriting/${scan._id}/save`, {
              method: "POST",
              body: { resume: true, confirmed: true },
            })
              .then((r) => onSaved(r.noteId))
              .catch((e) => setError(errorMessage(e)))
              .finally(() => {
                lock.current = false;
                onBusy(false);
              });
          }}
        >
          Continue saving note
        </button>
        {error && <p role="alert">{error}</p>}
      </section>
    );
  return (
    <section className="scan-editor panel">
      <span className="eyebrow">Your review makes it yours</span>
      <h2>Check the words before saving.</h2>
      <p>
        Uncertain text is marked with [[unclear]]. Correct it against the
        original. Other words may also need correction.
      </p>
      {scan.warnings.map((w, i) => (
        <p key={i} className="scan-warning">
          {w}
        </p>
      ))}
      {error && <p role="alert">{error}</p>}
      <label>
        Note title
        <input
          value={title}
          maxLength={200}
          disabled={disabled}
          onChange={(e) => {
            setTitle(e.target.value);
            setChecked(false);
          }}
        />
      </label>
      {pages.map((p, i) => (
        <fieldset key={p.number}>
          <legend>Page {p.number}</legend>
          {p.uncertain.length > 0 && (
            <aside className="scan-warning">
              <strong>Check these uncertain passages</strong>
              <ul>
                {p.uncertain.map((s, j) => (
                  <li key={j}>
                    <mark>{s}</mark>
                  </li>
                ))}
              </ul>
            </aside>
          )}
          <label htmlFor={`scan-page-${i}`}>
            Reviewed text · page {p.number}
          </label>
          <textarea
            id={`scan-page-${i}`}
            rows={15}
            maxLength={12000}
            disabled={disabled}
            value={p.text}
            onChange={(e) => {
              setPages((previous) =>
                previous.map((v, j) =>
                  j === i ? { ...v, text: e.target.value } : v,
                ),
              );
              setChecked(false);
            }}
          />
        </fieldset>
      ))}
      <details>
        <summary>Connect this note to your study space</summary>
        {options.error ? (
          <p role="alert">
            {options.error}
            <button className="text-link" onClick={options.reload}>
              Retry connections
            </button>
          </p>
        ) : (
          <>
            <label>
              Related book
              <select
                disabled={disabled}
                value={book}
                onChange={(e) => setBook(e.target.value)}
              >
                <option value="">Independent note</option>
                {options.data?.books.map((b) => (
                  <option key={b._id} value={b._id}>
                    {b.title}
                  </option>
                ))}
              </select>
            </label>
            <CoursePicker
              selected={courses}
              onChange={setCourses}
              disabled={disabled}
            />
          </>
        )}
      </details>
      <label className="scan-confirm">
        <input
          type="checkbox"
          checked={checked}
          disabled={disabled}
          onChange={(e) => setChecked(e.target.checked)}
        />
        <span>
          I reviewed the text against my original and want to save it as a
          digital note.
        </span>
      </label>
      <div className="actions">
        <button
          className="btn primary"
          disabled={
            disabled ||
            !checked ||
            !title.trim() ||
            !pages.some((p) => p.text.trim())
          }
          onClick={() => void action(true)}
        >
          {disabled ? "Saving…" : "Confirm & save digital note"}
        </button>
        <button
          className="btn secondary"
          disabled={disabled || !dirty}
          onClick={() => void action(false)}
        >
          Save review draft
        </button>
      </div>
    </section>
  );
}
