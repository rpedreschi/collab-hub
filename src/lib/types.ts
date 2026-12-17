export type Stage = "problem" | "options" | "pick" | "discuss" | "compromise" | "tiebreak" | "done";
export type Mode = "live" | "async";
export type AddPolicy = "direct" | "nominate";
export type OptionsSource = "fill" | "ai_all";
export type Role = "creator" | "member" | "tiebreaker";

export const STAGES: { key: Stage; label: string }[] = [
  { key: "problem", label: "Problem" },
  { key: "options", label: "Options" },
  { key: "pick", label: "React" },
  { key: "discuss", label: "Discuss" },
  { key: "compromise", label: "Compromise" },
  { key: "tiebreak", label: "Tiebreak" },
  { key: "done", label: "Decided" },
];

export type ResolveMethod =
  | "unanimous"
  | "majority"
  | "ai_recommendation"
  | "tiebreak_unanimous"
  | "tiebreak_majority"
  | "ai_final_call";

export const METHOD_LABEL: Record<ResolveMethod, string> = {
  unanimous: "Everyone agreed",
  majority: "Majority decision",
  ai_recommendation: "AI compromise, accepted",
  tiebreak_unanimous: "Agreed after tiebreak",
  tiebreak_majority: "Majority after tiebreak",
  ai_final_call: "AI final call",
};

export interface RoomResult {
  optionId: string | null;
  method: ResolveMethod;
  tally: Record<string, number>;
  aiOutputId?: string;
}

export interface StageLogEntry {
  stage: Stage;
  at: string;
  reason: "all_submitted" | "deadline" | "forced" | "rejected" | "accepted";
  missing: string[]; // member ids that didn't submit
}

/** One AI-written segment plus which members it came from. */
export interface Segment {
  text: string;
  memberIds: string[];
}

export interface Contribution {
  memberId: string;
  points: string[];
  kept: string; // "what we kept from your input"
}

export interface ProblemPayload {
  segments: Segment[];
  statement: string;
  conflicts: string[];
  contributions: Contribution[];
  missing?: string[];
}

export interface OptionsPayload {
  options: { id: string; text: string; source: string; mergedFrom: string[] }[];
  contributions: Contribution[];
  missing?: string[];
}

export interface RecommendPayload {
  optionId: string;
  segments: Segment[]; // reasoning, attributed
  reasoning: string;
  contributions: Contribution[];
  missing?: string[];
}

export interface DiscussionPayload {
  segments: Segment[]; // where the group agrees / is stuck, attributed
  agree: string[]; // option ids still in play, best first
  question: string; // what to talk about next
  contributions: Contribution[];
  missing?: string[];
}

export type ReactionValue = "love" | "fine" | "no";

/** How a new round was started: narrowed from a shortlist, or started over. */
export interface RoundPayload {
  mode: "narrow" | "restart";
  round: number;
  question: string; // the sharper question for a narrowing round
  segments: Segment[]; // why this shortlist, attributed
  contributions: Contribution[];
  shortlist: { id: string; text: string }[];
  startedBy: string;
  startedByName: string;
  previousResult: RoomResult | null;
}

export interface NominationAdvicePayload {
  nominationId: string;
  recommendation: "add" | "skip";
  reasoning: string;
}
