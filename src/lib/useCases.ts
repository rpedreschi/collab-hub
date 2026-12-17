// Kinds of decision a room can be about. Shared by the create form, the room
// screens (example text) and the AI prompts (so they know what they're helping with).

export interface UseCase {
  key: string;
  label: string;
  /** Plain words for the AI prompts. */
  about: string;
  title: string;
  entry: string;
  option: string;
}

export const USE_CASES: UseCase[] = [
  {
    key: "dinner",
    label: "🍝 Dinner",
    about: "where or what to eat",
    title: "Where should we eat Friday?",
    entry: "E.g. Somewhere quiet enough to talk. Under $30 each. Not pizza, I've had it twice this week.",
    option: "E.g. The new Thai place",
  },
  {
    key: "movie",
    label: "🎬 Movie or show",
    about: "a movie or show to watch",
    title: "What should we watch tonight?",
    entry: "E.g. Something funny, under two hours. Nothing scary, I'll be up all night.",
    option: "E.g. A film you've been meaning to see",
  },
  {
    key: "weekend",
    label: "🏕️ Plans or a trip",
    about: "plans, an outing or a trip",
    title: "What should we do for the long weekend?",
    entry: "E.g. Somewhere we can drive to. Outdoors if the weather's good. Back by Sunday night.",
    option: "E.g. Camping at the lake",
  },
  {
    key: "purchase",
    label: "🛋️ Something to buy",
    about: "something to buy",
    title: "Which couch should we get?",
    entry: "E.g. Under $1,500. Has to fit through the stairwell. Easy to clean, we have a dog.",
    option: "E.g. A specific model or store",
  },
  {
    key: "home",
    label: "🏠 Home and family",
    about: "a home, family or household question (chores, rules, routines, money, who does what)",
    title: "How should we split the chores?",
    entry: "E.g. I don't mind cooking but I hate dishes. Weeknights are hard for me.",
    option: "E.g. Rotate every week",
  },
  {
    key: "strategy",
    label: "📈 Strategy or plan",
    about: "a strategy, plan or approach (for a business, project, team or group), where the options are approaches with trade-offs",
    title: "Should we raise prices next quarter?",
    entry: "E.g. I'm worried we'll lose small customers. Cash runs tight by June. I'd rather test it than switch everyone at once.",
    option: "E.g. Raise prices for new customers only",
  },
  {
    key: "debate",
    label: "⚖️ Settle a debate",
    about: "a disagreement to settle, where the options are positions or ways forward",
    title: "Hire a specialist or train someone in-house?",
    entry: "E.g. Where you stand, why, and what would change your mind.",
    option: "E.g. A position or a middle ground",
  },
  {
    key: "other",
    label: "✨ Something else",
    about: "",
    title: "What do we need to decide?",
    entry: "E.g. What matters most to you, what you'd rule out, and any limits like money or time.",
    option: "E.g. Your first idea",
  },
];

export function caseFor(key: string | null | undefined): UseCase {
  return USE_CASES.find((u) => u.key === key) ?? USE_CASES[USE_CASES.length - 1];
}

/** "Kind of decision: ..." line for AI prompts, or "" when it's open-ended. */
export function kindLine(key: string | null | undefined): string {
  const about = caseFor(key).about;
  return about ? `Kind of decision: ${about}.\n` : "";
}
