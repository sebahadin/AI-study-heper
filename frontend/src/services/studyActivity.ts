export interface StudyVisit {
  kind: string;
  id?: string;
  area?: string;
  action: "viewed" | "browsed";
}
const idPattern = "[a-f0-9]{24}";
export function studyVisit(pathname: string, search = ""): StudyVisit | null {
  const detail = new RegExp(
    `^/(courses|books|notes|documents|flashcards/(?:edit)|study-tools|learning/attempts|chat)/(${idPattern})(?:/(?:edit|practice))?/?$`,
    "i",
  ).exec(pathname);
  if (detail) {
    const kind: Record<string, string> = {
      courses: "course",
      books: "book",
      notes: "note",
      documents: "document",
      "flashcards/edit": "flashcard",
      "study-tools": "study",
      "learning/attempts": "quiz",
      chat: "conversation",
    };
    return { kind: kind[detail[1]], id: detail[2], action: "viewed" };
  }
  const area =
    /^\/(courses|books|notes|documents|flashcards|study-tools|learning|chat)(?:\/list)?\/?$/.exec(
      pathname,
    )?.[1];
  if (!area) return null;
  const course = new URLSearchParams(search).get("course");
  if (course && new RegExp(`^${idPattern}$`, "i").test(course))
    return { kind: "course", id: course, action: "viewed" };
  return { kind: "collection", area, action: "browsed" };
}
export function studyMutation(path: string, method = "GET") {
  if (!["POST", "PATCH"].includes(method.toUpperCase())) return false;
  return /^\/(?:courses|books|notes|flashcards)(?:\/[a-f0-9]{24})?$|^\/documents\/[a-f0-9]{24}\/complete$|^\/learning\/attempts\/[a-f0-9]{24}\/answers\/|^\/study-tools\/[a-f0-9]{24}\/actions$|^\/handwriting\/[a-f0-9]{24}\/save$/i.test(
    path.split("?")[0],
  );
}
