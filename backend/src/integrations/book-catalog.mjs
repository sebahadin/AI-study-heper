import { readBoundedBody } from "./bounded-body.mjs";
import { ChatError } from "../chat/policy.mjs";
export const CATALOG_CACHE_MS = 60 * 60 * 1000;
export class BookCatalog {
  constructor({ fetchImpl = fetch, clock = () => Date.now() } = {}) {
    Object.assign(this, { fetchImpl, clock });
    this.cache = new Map();
    this.nextRequestAt = 0;
  }
  async search(query) {
    if (
      typeof query !== "string" ||
      !query.trim() ||
      query.length > 160 ||
      /[\p{Cc}]/u.test(query)
    ) {
      throw new ChatError(
        400,
        "invalid_catalog_query",
        "Enter a subject or book title of up to 160 characters.",
      );
    }
    query = query.trim();
    const key = query.toLowerCase(),
      cached = this.cache.get(key);
    if (cached && cached.expiresAt > this.clock()) {
      return cached.value;
    }
    if (this.clock() < this.nextRequestAt) {
      throw new ChatError(
        429,
        "catalog_busy",
        "Book discovery is busy. Try again in a moment.",
      );
    }
    this.nextRequestAt = this.clock() + 1000;
    try {
      const url = new URL("https://openlibrary.org/search.json");
      url.search = new URLSearchParams({
        q: query,
        fields: "key,title,author_name,first_publish_year,subject",
        limit: "12",
      });
      const response = await this.fetchImpl(url, {
        headers: {
          Accept: "application/json",
          "User-Agent":
            "Classmate/1.0 (https://github.com/sebahadin/AI-study-heper)",
        },
        signal: AbortSignal.timeout(10000),
        redirect: "error",
      });
      if (!response.ok) {
        throw new Error();
      }
      const raw = JSON.parse(
        (await readBoundedBody(response.body, 300000)).toString(),
      );
      if (!Array.isArray(raw.docs)) {
        throw new Error();
      }
      const checkedAt = new Date(this.clock()).toISOString();
      const tokens = query.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) || [];
      const books = raw.docs
        .filter(
          (d) =>
            /^\/works\/OL[0-9]+W$/.test(d.key || "") &&
            typeof d.title === "string" &&
            d.title.trim() &&
            d.title.length <= 300 &&
            Array.isArray(d.author_name) &&
            d.author_name.length &&
            d.author_name.every(
              (a) => typeof a === "string" && a.trim() && a.length <= 150,
            ),
        )
        .slice(0, 8)
        .map((d) => {
          const subjects = Array.isArray(d.subject)
            ? d.subject
                .filter((v) => typeof v === "string" && v.length < 100)
                .slice(0, 40)
            : [];
          const matched = subjects
            .filter((s) => tokens.some((t) => s.toLowerCase().includes(t)))
            .slice(0, 3);
          return {
            key: d.key,
            title: d.title,
            authors: d.author_name.slice(0, 3),
            year: Number.isInteger(d.first_publish_year)
              ? d.first_publish_year
              : null,
            href: "https://openlibrary.org" + d.key,
            checkedAt,
            reason: matched.length
              ? `The catalog lists these related subjects: ${matched.join(", ")}.`
              : `Returned by Open Library for “${query}”. Check its description and edition to judge suitability.`,
            source: "Open Library",
            verification:
              "Title and author names checked against the catalog record; content suitability is not verified.",
          };
        });
      const value = { query, books, source: "Open Library", checkedAt };
      if (this.cache.size >= 200) {
        this.cache.delete(this.cache.keys().next().value);
      }
      this.cache.set(key, {
        expiresAt: this.clock() + CATALOG_CACHE_MS,
        value,
      });
      return value;
    } catch {
      throw new ChatError(
        503,
        "catalog_unavailable",
        "The book catalog is unavailable. Your library is still available; try discovery again later.",
      );
    }
  }
}
