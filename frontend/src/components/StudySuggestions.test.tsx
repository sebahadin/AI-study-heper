import { StrictMode } from 'react';
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Link, Route, Routes } from "react-router-dom";
import {
  StudySuggestionsProvider,
  StudySuggestionsLauncher,
} from "./StudySuggestions";
import { studyVisit, studyMutation } from "../services/studyActivity";
const session = {
  _id: "suggestions",
  status: "ready",
  artifactId: "draft",
  interests: "",
  position: 0,
  completed: false,
  suggestedCount: 5,
  selection: {
    library: true,
    notes: [],
    documents: [],
    books: [],
    courses: [],
  },
  cards: [0, 1, 2].map((id) => ({
    id,
    front: `Recent concept ${id + 1}?`,
    topic: "Cell biology",
    reason: "You recently read your cell membrane note.",
    relevance: 90 - id,
    revealed: false,
  })),
};
beforeEach(() => {
  sessionStorage.clear();
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      Response.json({
        session,
        refresh: {
          status: "current",
          eligible: false,
          pollMs: 30000,
          dwellMs: 8000,
          nextAt: null,
        },
      }),
    ),
  );
});
function mount(path = "/dashboard") {
  render(
    <MemoryRouter initialEntries={[path]}>
      <StudySuggestionsProvider userId="student">
        <StudySuggestionsLauncher />
        <Link to="/books">My books</Link>
        <Routes>
          <Route path="/dashboard" element={<p>Dashboard</p>} />
          <Route path="/books" element={<p>My library</p>} />
          <Route
            path="/notes/add"
            element={<textarea aria-label="Your note" />}
          />
        </Routes>
      </StudySuggestionsProvider>
    </MemoryRouter>,
  );
}
describe("Suggestions across the workspace", () => {
  it("offers recent-activity questions in a top-right panel without a subject form", async () => {
    mount();
    const dialog = await screen.findByRole("dialog", {
      name: "Study suggestions",
    });
    expect(dialog).toHaveAttribute("aria-modal", "false");
    expect(
      await screen.findByRole("heading", { name: "Recent concept 1?" }),
    ).toBeVisible();
    expect(screen.getByRole("textbox", { name: "Your flashcard answer" })).toBeVisible();
    expect(screen.queryByLabelText(/subject|interest/i)).not.toBeInTheDocument();
    expect(screen.queryByText("Choose your focus")).not.toBeInTheDocument();
  });
  it("keeps progress as the user navigates between pages and can close with Escape", async () => {
    let current = structuredClone(session);
    vi.mocked(fetch).mockImplementation(async (path) => {
      if (String(path).endsWith("/interact")) {
        current = {
          ...current,
          cards: current.cards.map((c, i) =>
            i === 0
              ? { ...c, revealed: true, back: "A source-grounded answer." }
              : c,
          ),
        };
      }
      return Response.json({
        session: current,
        refresh: {
          status: "current",
          eligible: false,
          pollMs: 30000,
          dwellMs: 8000,
          nextAt: null,
        },
      });
    });
    const user = userEvent.setup();
    mount();
    await user.click(
      await screen.findByRole("button", { name: "Reveal answer" }),
    );
    expect(await screen.findByText("A source-grounded answer.")).toBeVisible();
    await user.click(screen.getByRole("link", { name: "My books" }));
    expect(await screen.findByText("My library")).toBeVisible();
    await user.click(
      screen.getByRole("button", { name: /^Study suggestions$/ }),
    );
    expect(await screen.findByText("A source-grounded answer.")).toBeVisible();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
  it("does not interrupt writing with an automatic popup or steal editor focus", async () => {
    mount("/notes/add");
    await waitFor(() => expect(vi.mocked(fetch)).toHaveBeenCalled());
    await waitFor(() =>
      expect(
        screen.getByRole("button", {
          name: "Study suggestions, three new questions",
        }),
      ).toBeVisible(),
    );
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    const user = userEvent.setup();
    await user.click(screen.getByRole("textbox", { name: "Your note" }));
    await user.type(
      screen.getByRole("textbox", { name: "Your note" }),
      "My next idea",
    );
    expect(screen.getByRole("textbox", { name: "Your note" })).toHaveFocus();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
  it("waits after completion instead of regenerating on every page load", async () => {
    vi.mocked(fetch).mockResolvedValue(
      Response.json({
        session: { ...session, completed: true, position: 2 },
        refresh: {
          status: "cooldown",
          eligible: false,
          nextAt: new Date(Date.now() + 300000).toISOString(),
          pollMs: 30000,
          dwellMs: 8000,
        },
      }),
    );
    mount();
    await waitFor(() => expect(vi.mocked(fetch)).toHaveBeenCalled());
    expect(
      vi.mocked(fetch).mock.calls.some(([, init]) => init?.method === "POST"),
    ).toBe(false);
  });
});
describe('Initialization and background completion',()=>{
 it('initializes immediately under React Strict Mode',async()=>{
  render(<StrictMode><MemoryRouter><StudySuggestionsProvider userId="strict-user"><StudySuggestionsLauncher/></StudySuggestionsProvider></MemoryRouter></StrictMode>);
  expect(await screen.findByRole('dialog',{name:'Study suggestions'})).toBeVisible();
 });
 it('notifies when a generating set becomes ready with the same ID',async()=>{
  let complete=false;vi.mocked(fetch).mockImplementation(async()=>Response.json({session:complete?session:{_id:session._id,status:'generating'},refresh:{status:complete?'current':'generating',eligible:false,pollMs:30000,dwellMs:8000,nextAt:null}}));
  mount();await waitFor(()=>expect(vi.mocked(fetch)).toHaveBeenCalled());expect(screen.queryByRole('dialog')).not.toBeInTheDocument();complete=true;window.dispatchEvent(new Event('online'));expect(await screen.findByRole('dialog',{name:'Study suggestions'})).toBeVisible();
 });
});
describe("Meaningful activity signals", () => {
  it("identifies material and course visits without collecting text or public page activity", () => {
    const id = "a".repeat(24);
    expect(studyVisit("/notes/" + id + "/edit")).toEqual({
      kind: "note",
      id,
      action: "viewed",
    });
    expect(studyVisit("/books", "?course=" + id)).toEqual({
      kind: "course",
      id,
      action: "viewed",
    });
    expect(studyVisit("/courses")).toEqual({
      kind: "collection",
      area: "courses",
      action: "browsed",
    });
    for (const path of ["/", "/login", "/privacy", "/dashboard", "/notes/add"])
      expect(studyVisit(path)).toBe(null);
  });
  it("signals explicit study writes, excluding background polling and suggestion interactions", () => {
    const id = "a".repeat(24);
    expect(studyMutation("/notes/" + id, "PATCH")).toBe(true);
    expect(
      studyMutation("/learning/attempts/" + id + "/answers/q1", "POST"),
    ).toBe(true);
    for (const path of [
      "/learning/discovery/refresh",
      "/learning/activity",
      "/learning/" + id + "/report",
      "/study-tools/" + id,
    ])
      expect(studyMutation(path, "GET")).toBe(false);
    expect(
      studyMutation("/learning/discovery/" + id + "/interact", "POST"),
    ).toBe(false);
  });
});
