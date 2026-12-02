import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import DiscoveryWidget from "./DiscoveryWidget";
import { StudySuggestionsProvider } from "../../components/StudySuggestions";
import { SessionReflection } from "./SessionReflection";
import HandwritingPage from "../notes/HandwritingPage";
import BookDiscoveryPage from "../books/BookDiscoveryPage";
import { attemptFixture } from "./fixtures.test-data";
import type {
  DiscoverySession,
  HandwritingScan,
} from "../../services/enrichment";
const selection = {
  library: true,
  notes: [],
  documents: [],
  books: [],
  courses: [],
};
const discovery: DiscoverySession = {
  _id: "session",
  status: "ready",
  artifactId: "draft",
  interests: "Algorithms",
  position: 0,
  completed: false,
  suggestedCount: 5,
  selection,
  cards: [0, 1, 2].map((id) => ({
    id,
    front: `Question ${id + 1}`,
    topic: "Algorithms",
    reason: "Connected to your selected notes.",
    relevance: 90 - id,
    revealed: false,
  })),
};
const transcript: HandwritingScan = {
  _id: "scan",
  title: "Algorithms notes",
  filename: "handwriting.png",
  mediaType: "image/png",
  status: "draft",
  revision: 2,
  pageCount: 1,
  pages: [
    {
      number: 1,
      text: "Use [[unclear: sorted]] input.",
      uncertain: ["sorted"],
    },
  ],
  warnings: ["Check the uncertain word."],
  error: null,
  noteId: null,
  createdAt: "2026-11-30T12:00:00Z",
};
beforeEach(() => {
  sessionStorage.clear();
  vi.stubGlobal("fetch", vi.fn());
  HTMLDialogElement.prototype.showModal = vi.fn(function (
    this: HTMLDialogElement,
  ) {
    this.setAttribute("open", "");
  });
  HTMLDialogElement.prototype.close = vi.fn(function (this: HTMLDialogElement) {
    this.removeAttribute("open");
  });
});
function mount(element: React.ReactNode, path = "/dashboard") {
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/dashboard" element={element} />
        <Route path="/learning" element={element} />
        <Route path="/books/discover" element={element} />
        <Route path="/books/:id" element={<p>Saved book page</p>} />
        <Route path="/notes/digitize/:id" element={element} />
        <Route path="/notes/:id" element={<p>Saved digital note page</p>} />
        <Route path="/study-tools/:id" element={<p>Quiz draft to review</p>} />
      </Routes>
    </MemoryRouter>,
  );
}
describe("Personalized curiosity cards", () => {
  function mockCardInteractions(failReveal = false) {
    let session = structuredClone(discovery);
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      if (String(input).endsWith("/interact")) {
        const body = JSON.parse(String(init?.body));
        if (body.action === "reveal") {
          if (failReveal)
            return Response.json({ error: "Please retry revealing this card." }, { status: 503 });
          session = {
            ...session,
            cards: session.cards.map((card, i) => i === body.position
              ? { ...card, revealed: true, back: `Supported answer ${i + 1}`, citations: [] }
              : card),
          };
        } else {
          session = { ...session, position: Math.min(2, session.position + 1) };
        }
      }
      return Response.json({ session });
    });
  }
  it("flips in both directions by click, Space and Enter without recording duplicate reveals, and resets the next card", async () => {
    mockCardInteractions();
    const user = userEvent.setup();
    mount(<StudySuggestionsProvider userId="test-user"><DiscoveryWidget /></StudySuggestionsProvider>);
    const control = await screen.findByRole("button", { name: "Flip for answer: Question 1" });
    expect(control).toHaveAttribute("aria-expanded", "false");
    await user.click(control);
    expect(await screen.findByText("Supported answer 1")).toBeInTheDocument();
    expect(control).toHaveAttribute("aria-expanded", "true");
    expect(control).toHaveFocus();
    expect(screen.queryByRole("heading", { name: "Question 1" })).not.toBeInTheDocument();
    await user.click(control);
    expect(screen.getByRole("heading", { name: "Question 1" })).toBeInTheDocument();
    expect(screen.getByText("Supported answer 1").closest("article")).toHaveAttribute("inert");
    await user.keyboard(" ");
    expect(control).toHaveAttribute("aria-expanded", "true");
    expect(control).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(control).toHaveAttribute("aria-expanded", "false");
    expect(control).toHaveFocus();
    expect(vi.mocked(fetch).mock.calls.filter(([path, init]) =>
      String(path).endsWith("/interact") && JSON.parse(String(init?.body)).action === "reveal",
    )).toHaveLength(1);
    await user.click(screen.getByRole("button", { name: "Next flashcard" }));
    const next = await screen.findByRole("button", { name: "Flip for answer: Question 2" });
    expect(next).toHaveAttribute("aria-expanded", "false");
    await waitFor(() => expect(next).toHaveFocus());
    expect(screen.getByRole("heading", { name: "Question 2" })).toBeInTheDocument();
  });
  it("keeps keyboard focus while loading the answer and ignores repeated activation", async () => {
    let finish: (() => void) | undefined;
    const response = new Promise<Response>((resolve) => {
      finish = () => resolve(Response.json({ session: {
        ...discovery,
        cards: discovery.cards.map((card, i) => i === 0
          ? { ...card, revealed: true, back: "Loaded answer", citations: [] }
          : card),
      } }));
    });
    vi.mocked(fetch).mockImplementation(async (input) =>
      String(input).endsWith("/interact") ? response : Response.json({ session: discovery }),
    );
    const user = userEvent.setup();
    mount(<StudySuggestionsProvider userId="test-user"><DiscoveryWidget /></StudySuggestionsProvider>);
    const control = await screen.findByRole("button", { name: "Flip for answer: Question 1" });
    await user.click(control);
    expect(control).toHaveAttribute("aria-disabled", "true");
    expect(control).toBeEnabled();
    expect(control).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(vi.mocked(fetch).mock.calls.filter(([path]) => String(path).endsWith("/interact"))).toHaveLength(1);
    finish?.();
    expect(await screen.findByText("Loaded answer")).toBeInTheDocument();
    expect(control).toHaveFocus();
    expect(control).toHaveAttribute("aria-disabled", "false");
  });
  it("keeps the question visible and allows retry when the first answer cannot be loaded", async () => {
    mockCardInteractions(true);
    const user = userEvent.setup();
    mount(<StudySuggestionsProvider userId="test-user"><DiscoveryWidget /></StudySuggestionsProvider>);
    const control = await screen.findByRole("button", { name: "Flip for answer: Question 1" });
    await user.click(control);
    expect(await screen.findByRole("alert")).toHaveTextContent("Please retry revealing this card.");
    expect(control).toHaveAttribute("aria-expanded", "false");
    expect(control).toBeEnabled();
    expect(screen.getByRole("heading", { name: "Question 1" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Next flashcard" })).not.toBeInTheDocument();
  });
  it("preserves a submitted flashcard answer after grading fails and retries without submitting twice", async () => {
    let session = structuredClone(discovery), fail = true;
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      const path = String(input), body = init?.body ? JSON.parse(String(init.body)) : {};
      if (path.endsWith("/answers")) session = { ...session, cards: session.cards.map((card, i) => i === 0
        ? { ...card, revealed: true, back: "Supported answer", answer: { value: body.answer, assessment: null } }
        : card) };
      if (path.endsWith("/assess")) {
        if (fail) return Response.json({ error: "Grading is unavailable. Your answer is saved." }, { status: 503 });
        session = { ...session, cards: session.cards.map((card, i) => i === 0 ? { ...card, answer: { value: card.answer!.value,
          assessment: { status: "ready", outcome: "graded", earned: 2, verdict: "Correct", confidence: "high", basis: "reference", confidenceReason: "The supplied answer clearly establishes this result.", feedback: "Correct. Your explanation matches the reference.", criteria: [] } } } : card) };
      }
      return Response.json({ session });
    });
    const user = userEvent.setup();
    mount(<StudySuggestionsProvider userId="test-user"><DiscoveryWidget /></StudySuggestionsProvider>);
    await user.type(await screen.findByRole("textbox", { name: "Your flashcard answer" }), "An equivalent explanation.");
    await user.click(screen.getByRole("button", { name: "Check my answer" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Your answer is saved");
    expect(screen.queryByRole("textbox", { name: "Your flashcard answer" })).not.toBeInTheDocument();
    await user.click(screen.getByText("Your saved answer")); expect(screen.getByText("An equivalent explanation.")).toBeVisible();
    fail = false; await user.click(screen.getByRole("button", { name: "Get AI feedback" }));
    expect(await screen.findByText("High confidence")).toBeVisible(); expect(screen.getByRole("heading", { name: "Correct" })).toBeVisible();
    expect(vi.mocked(fetch).mock.calls.filter(([path]) => String(path).endsWith("/answers"))).toHaveLength(1);
  });
  it("reveals one answer at a time, advances through three cards and lets the user change quiz length", async () => {
    let session = structuredClone(discovery);
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      const path = String(input),
        body = init?.body ? JSON.parse(String(init.body)) : {};
      if (path.endsWith("/interact")) {
        if (body.action === "reveal")
          session = {
            ...session,
            cards: session.cards.map((c, i) =>
              i === body.position
                ? {
                    ...c,
                    revealed: true,
                    back: `Supported answer ${i + 1}`,
                    citations: [],
                  }
                : c,
            ),
          };
        else
          session = {
            ...session,
            position: Math.min(2, session.position + 1),
            completed: session.position === 2,
          };
        return Response.json({ session });
      }
      if (path.endsWith("/quiz"))
        return Response.json({ artifact: { _id: "quiz" } });
      return Response.json({ session });
    });
    const user = userEvent.setup();
    mount(
      <StudySuggestionsProvider userId="test-user">
        <DiscoveryWidget />
      </StudySuggestionsProvider>,
    );
    expect(
      await screen.findByRole("heading", { name: "Question 1" }),
    ).toBeVisible();
    expect(screen.queryByText("Supported answer 1")).not.toBeInTheDocument();
    for (let i = 0; i < 3; i++) {
      await user.click(screen.getByRole("button", { name: "Reveal answer" }));
      expect(
        await screen.findByText(`Supported answer ${i + 1}`),
      ).toBeInTheDocument();
      await user.click(
        screen.getByRole("button", {
          name: i === 2 ? "Finish these cards" : "Next flashcard",
        }),
      );
    }
    const count = await screen.findByRole("spinbutton", {
      name: "Suggested quiz question count",
    });
    await user.clear(count);
    await user.type(count, "7");
    await user.click(
      screen.getByRole("button", { name: "Preview practice quiz" }),
    );
    expect(await screen.findByText("Quiz draft to review")).toBeVisible();
    const call = vi
      .mocked(fetch)
      .mock.calls.find(([p]) => String(p).endsWith("/quiz"));
    expect(JSON.parse(String(call?.[1]?.body)).count).toBe(7);
    expect(
      vi.mocked(fetch).mock.calls.some(([p]) => String(p).includes("/actions")),
    ).toBe(false);
  });
  it("automatically requests activity-based suggestions without asking for a subject, and keeps failures actionable", async () => {
    vi.mocked(fetch).mockImplementation(async (_input, init) =>
      init?.method === "POST"
        ? Response.json(
            { error: "Indexing is still in progress." },
            { status: 503 },
          )
        : Response.json({
            session: null,
            refresh: {
              status: "eligible",
              eligible: true,
              nextAt: null,
              pollMs: 30000,
              dwellMs: 8000,
            },
          }),
    );
    mount(
      <StudySuggestionsProvider userId="test-user">
        <DiscoveryWidget />
      </StudySuggestionsProvider>,
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Indexing is still in progress.",
    );
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    const generation = vi
      .mocked(fetch)
      .mock.calls.find(
        ([path]) => String(path) === "/api/learning/discovery/refresh",
      );
    expect(JSON.parse(String(generation?.[1]?.body))).toEqual({});
    expect(
      screen.getByRole("button", { name: "Retry suggestions" }),
    ).toBeEnabled();
  });
});
describe("Reports and improvement evidence", () => {
  it("automatically prepares a bounded report and offers a targeted retest after a missed question", async () => {
    vi.mocked(fetch).mockResolvedValue(
      Response.json({
        report: {
          status: "ready",
          source: "ai",
          retryable: false,
          overview: "One useful starting point.",
          strengths: [],
          focusAreas: [{ questionId: "q1", comment: "Revisit sorted input." }],
          nextSteps: ["Try one example."],
          recommendations: [],
          coverage: "This saved attempt.",
        },
      }),
    );
    const attempt = {
      ...structuredClone(attemptFixture),
      status: "completed" as const,
      summary: {
        ...attemptFixture.summary,
        misses: [
          {
            questionId: "q1",
            topic: "Sorted input",
            reason: "Incorrect choice",
          },
        ],
      },
    };
    mount(<SessionReflection attempt={attempt} />, "/learning");
    expect(await screen.findByText("One useful starting point.")).toBeVisible();
    expect(screen.getByRole("button", { name: "Try it again" })).toBeEnabled();
    expect(vi.mocked(fetch).mock.calls[0][1]?.method).toBe("POST");
  });
  it("shows partial old/new evidence with advisory labels and a satisfying stopping action", async () => {
    vi.mocked(fetch).mockImplementation(async (input) =>
      Response.json(
        String(input).endsWith("/comparison")
          ? {
              comparison: {
                previousAttemptId: "old",
                questionId: "q1",
                topic: "Explain ordering.",
                previousAnswer: "Earlier idea",
                currentAnswer: "Clearer idea",
                before: 1,
                after: 2,
                possible: 3,
                status: "improved",
                feedback: "This is partial improvement; one detail remains.",
                advisory: true,
                criteria: [],
                next: null,
              },
            }
          : {
              report: {
                status: "ready",
                source: "automatic",
                retryable: false,
                overview: "Two rubric points.",
                strengths: [],
                focusAreas: [],
                nextSteps: [],
                recommendations: [],
                coverage: "This attempt.",
              },
            },
      ),
    );
    const attempt = {
      ...structuredClone(attemptFixture),
      status: "completed" as const,
      review: { previousAttemptId: "old", questionId: "q1" },
    };
    const user = userEvent.setup();
    mount(<SessionReflection attempt={attempt} />, "/learning");
    expect(
      await screen.findByText(
        "This is partial improvement; one detail remains.",
      ),
    ).toBeVisible();
    await user.click(screen.getByText("Compare your own words"));
    expect(screen.getByText("Earlier idea")).toBeVisible();
    expect(screen.getByText("Clearer idea")).toBeVisible();
    expect(
      screen.getByRole("link", { name: "Finish for now" }),
    ).toHaveAttribute("href", "/learning");
  });
});
describe("Reviewed handwriting", () => {
  function mockScan(fail = false) {
    vi.mocked(fetch).mockImplementation(async (input) => {
      const path = String(input);
      if (path.endsWith("/save"))
        return fail
          ? Response.json(
              { error: "This draft changed. Reload before saving." },
              { status: 409 },
            )
          : Response.json({ noteId: "digital" });
      if (path === "/api/handwriting/policy")
        return Response.json({ maxPages: 5, maxBytes: 10485760 });
      if (path === "/api/handwriting")
        return Response.json({ scans: [transcript] });
      if (path === "/api/documents/options")
        return Response.json({ courses: [], books: [], notes: [] });
      if (path === "/api/courses") return Response.json({ courses: [] });
      return Response.json({ scan: transcript });
    });
  }
  it("lets the user correct uncertain text and requires explicit confirmation before creating a note", async () => {
    mockScan();
    const user = userEvent.setup();
    mount(<HandwritingPage />, "/notes/digitize/scan");
    const text = await screen.findByRole("textbox", {
      name: "Reviewed text · page 1",
    });
    const save = screen.getByRole("button", {
      name: "Confirm & save digital note",
    });
    expect(save).toBeDisabled();
    expect(screen.getByText("sorted", { selector: "mark" })).toBeVisible();
    await user.clear(text);
    await user.type(text, "Binary search requires sorted input.");
    expect(
      vi.mocked(fetch).mock.calls.some(([p]) => String(p).endsWith("/save")),
    ).toBe(false);
    await user.click(
      screen.getByRole("checkbox", { name: /I reviewed the text/ }),
    );
    await user.click(save);
    expect(await screen.findByText("Saved digital note page")).toBeVisible();
    const call = vi
      .mocked(fetch)
      .mock.calls.find(([p]) => String(p).endsWith("/save"));
    expect(JSON.parse(String(call?.[1]?.body))).toMatchObject({
      confirmed: true,
      revision: 2,
      pages: [{ number: 1, text: "Binary search requires sorted input." }],
    });
  });
  it("preserves corrected text after a stale-save error", async () => {
    mockScan(true);
    const user = userEvent.setup();
    mount(<HandwritingPage />, "/notes/digitize/scan");
    const text = await screen.findByRole("textbox", {
      name: "Reviewed text · page 1",
    });
    await user.clear(text);
    await user.type(text, "My corrected words.");
    await user.click(
      screen.getByRole("checkbox", { name: /I reviewed the text/ }),
    );
    await user.click(
      screen.getByRole("button", { name: "Confirm & save digital note" }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "This draft changed",
    );
    expect(text).toHaveValue("My corrected words.");
  });
});
describe("Verified external reading ideas", () => {
  it("shows catalog evidence and requires review and confirmation before importing book metadata", async () => {
    vi.mocked(fetch).mockImplementation(async (input, init) =>
      String(input) === "/api/courses"
        ? Response.json({ courses: [] })
        : init?.method === "POST"
          ? Response.json({ book: { _id: "new" } })
          : Response.json({
              query: "biology",
              books: [
                {
                  key: "/works/OL1W",
                  title: "Biology foundations",
                  authors: ["Catalog Author"],
                  year: 2020,
                  href: "https://openlibrary.org/works/OL1W",
                  checkedAt: "2026-11-30T12:00:00Z",
                  reason: "Related catalog subject: biology.",
                  source: "Open Library",
                  verification:
                    "Title and authors checked against the catalog.",
                },
              ],
            }),
    );
    const user = userEvent.setup();
    mount(<BookDiscoveryPage />, "/books/discover");
    await user.type(screen.getByRole("searchbox"), "biology");
    await user.click(screen.getByRole("button", { name: "Discover books" }));
    expect(await screen.findByText("Biology foundations")).toBeVisible();
    expect(
      screen.getByRole("link", { name: /View catalog record/ }),
    ).toHaveAttribute("href", "https://openlibrary.org/works/OL1W");
    await user.click(screen.getByRole("button", { name: "Review & add" }));
    expect(
      screen.getByRole("button", { name: "Confirm & add book" }),
    ).toBeDisabled();
    expect(
      vi.mocked(fetch).mock.calls.some(([, i]) => i?.method === "POST"),
    ).toBe(false);
    await user.click(
      screen.getByRole("checkbox", { name: /I reviewed this catalog entry/ }),
    );
    await user.click(
      screen.getByRole("button", { name: "Confirm & add book" }),
    );
    expect(await screen.findByText("Saved book page")).toBeVisible();
  });
});
