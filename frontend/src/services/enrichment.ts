import type { ChatSelection, ChatCitation } from "./chat";
import type { Assessment } from "./learning";
import type { LibraryRecommendation } from "./learning";
export interface DiscoveryCard {
  id: number;
  front: string;
  topic: string;
  reason: string;
  relevance: number;
  revealed: boolean;
  answer?: { value: string; assessment: Assessment | null };
  back?: string;
  explanation?: string;
  citations?: ChatCitation[];
}
export interface DiscoverySession {
  _id: string;
  status: "ready" | "generating" | "failed";
  artifactId?: string;
  attemptId?: string | null;
  interests: string;
  position: number;
  completed: boolean;
  suggestedCount: number;
  selection: ChatSelection;
  cards: DiscoveryCard[];
  error?: string;
}
export interface DiscoveryPayload {
  session: DiscoverySession | null;
  refresh?: {status:string;eligible:boolean;nextAt:string|null;newActivities:number;requiredActivities:number;cooldownMs:number;dwellMs:number;pollMs:number};
}
export interface ProgressComparison {
  previousAttemptId: string;
  questionId: string;
  topic: string;
  previousAnswer: string | number | null;
  currentAnswer: string | number | null;
  before: number | null;
  after: number | null;
  possible: number;
  status: string;
  feedback: string;
  advisory: boolean;
  criteria: {
    description: string;
    before: number | null;
    after: number | null;
    possible: number;
    reason: string;
  }[];
  next?: { attemptId: string; questionId: string; topic: string } | null;
}
export interface SessionReport {
  status: string;
  source: "automatic" | "ai";
  retryable: boolean;
  overview: string;
  strengths: { questionId: string; comment: string }[];
  focusAreas: { questionId: string; comment: string }[];
  nextSteps: string[];
  recommendations: LibraryRecommendation[];
  coverage: string;
}
export interface ScanPage {
  number: number;
  text: string;
  uncertain: string[];
}
export interface HandwritingScan {
  _id: string;
  title: string;
  filename: string;
  courses?: string[];
  book?: string | null;
  mediaType: string;
  status: string;
  revision: number;
  pageCount: number;
  pages: ScanPage[];
  warnings: string[];
  error: string | null;
  noteId: string | null;
  createdAt: string;
}
export interface CatalogBook {
  key: string;
  title: string;
  authors: string[];
  year: number | null;
  href: string;
  checkedAt: string;
  reason: string;
  source: string;
  verification: string;
}
