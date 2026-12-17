export interface Followup {
  question: string;
  answer: string | null;
}

/** An entry plus any follow-up answers, as one text for the merge. */
export function entryWithFollowups(text: string, followups: Followup[]): string {
  const answered = followups.filter((f) => f.answer && f.answer.trim());
  if (!answered.length) return text;
  return `${text}\n\nFollow-up answers:\n${answered.map((f) => `Q: ${f.question}\nA: ${f.answer!.trim()}`).join("\n")}`;
}
