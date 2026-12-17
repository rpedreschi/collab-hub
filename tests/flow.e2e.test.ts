/**
 * End-to-end run of a full decision against a running app (npm run dev) and
 * the real Supabase project. Three throwaway users sign in with generated
 * magic links (no email sent) and go through: problem -> options -> split
 * pick -> compromise -> reject -> tiebreaker invited -> still split -> AI
 * final call. Users and the room are deleted afterwards.
 *
 * Run: npm run dev   (in another terminal), then npm run test:e2e
 */
import { config } from "dotenv";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createClient } from "@supabase/supabase-js";
import { randomUUID } from "node:crypto";

config({ path: ".env.local" });
const BASE = process.env.E2E_BASE_URL ?? "http://localhost:3000";
const URL = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const SERVICE = process.env.SUPABASE_SERVICE_ROLE_KEY!;
const admin = createClient(URL, SERVICE, { auth: { persistSession: false } });
const run = randomUUID().slice(0, 8);
const userIds: string[] = [];
let roomId = "";

class Person {
  cookies = new Map<string, string>();
  constructor(public name: string) {}
  private absorb(res: Response) {
    for (const c of res.headers.getSetCookie()) {
      const [pair] = c.split(";");
      const i = pair.indexOf("=");
      const k = pair.slice(0, i);
      const v = pair.slice(i + 1);
      if (v) this.cookies.set(k, v);
      else this.cookies.delete(k);
    }
  }
  private get cookieHeader() {
    return [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; ");
  }
  async signIn() {
    const email = `e2e-${this.name.toLowerCase()}-${run}@example.test`;
    const { data: u, error } = await admin.auth.admin.createUser({ email, email_confirm: true });
    if (error) throw error;
    userIds.push(u.user.id);
    const { data, error: e2 } = await admin.auth.admin.generateLink({ type: "magiclink", email });
    if (e2) throw e2;
    const link = `${BASE}/auth/confirm?token_hash=${data.properties.hashed_token}&type=email&next=/`;
    // A link preview only GETs: that must not sign anyone in or use up the link.
    const preview = await fetch(link, { redirect: "manual" });
    expect(preview.headers.get("location")).toContain("/auth/continue");
    expect(preview.headers.getSetCookie().some((c) => c.includes("auth-token"))).toBe(false);
    // The person taps "Tap to sign in", which POSTs the form.
    const res = await fetch(`${BASE}/auth/confirm`, {
      method: "POST",
      redirect: "manual",
      body: new URLSearchParams({ token_hash: data.properties.hashed_token, type: "email", next: "/" }),
    });
    this.absorb(res);
    expect(res.headers.get("location")).not.toContain("error");
  }
  async api(path: string, body?: unknown) {
    const res = await fetch(`${BASE}${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: { cookie: this.cookieHeader, "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    this.absorb(res);
    const json = await res.json();
    if (!res.ok) throw new Error(`${this.name} ${path}: ${res.status} ${JSON.stringify(json)}`);
    return json;
  }
  state() {
    return this.api(`/api/rooms/${roomId}`);
  }
  act(a: Record<string, unknown>) {
    return this.api(`/api/rooms/${roomId}`, a);
  }
}

async function waitForStage(p: Person, stage: string | string[], ms = 90000) {
  const end = Date.now() + ms;
  const want = Array.isArray(stage) ? stage : [stage];
  for (;;) {
    const s = await p.state();
    if (want.includes(s.room.stage) && !s.room.busy) return s;
    if (s.room.last_error) throw new Error(`AI step failed: ${s.room.last_error}`);
    if (Date.now() > end) throw new Error(`timed out waiting for ${stage}, at ${s.room.stage}`);
    await new Promise((r) => setTimeout(r, 1000));
  }
}

const rachel = new Person("Rachel");
const andy = new Person("Andy");
const tess = new Person("Tess");

describe("full decision flow", () => {
  beforeAll(async () => {
    const res = await fetch(BASE).catch(() => null);
    if (!res) throw new Error(`App not running at ${BASE}. Start it with npm run dev.`);
    await rachel.signIn();
    await andy.signIn();
    await tess.signIn();
  }, 60000);

  afterAll(async () => {
    if (roomId) await admin.from("rooms").delete().eq("id", roomId);
    for (const id of userIds) await admin.auth.admin.deleteUser(id);
  });

  it("runs problem -> options -> react -> discuss -> compromise -> reject -> tiebreak -> final call", async () => {
    // Create (Rachel) and join (Andy via the group link)
    const created = await rachel.api("/api/rooms", {
      title: "Where should we eat Friday?",
      useCase: "dinner",
      displayName: "Rachel",
      mode: "live",
      addPolicy: "direct",
      optionsSource: "fill",
      deadlineHours: 24,
      invites: [],
    });
    roomId = created.id;
    const groupToken = created.invites[0].token;
    await andy.api(`/api/invites/${groupToken}`, { displayName: "Andy" });

    // Problem: private entries. A vague one gets a private follow-up question first.
    const asked = await rachel.act({ type: "submit_problem", text: "Dinner" });
    expect(asked.followups?.length).toBeGreaterThan(0);
    let s = await rachel.state();
    expect(s.mine.followupsPending).toBe(true);
    expect(s.submitted.problem ?? []).not.toContain(s.me.id); // not done until answered
    const question = asked.followups[0].question as string;
    s = await andy.state();
    expect(s.mine.problem).toBeNull(); // Andy can't see Rachel's entry...
    expect(JSON.stringify(s)).not.toContain(question); // ...or her follow-up questions
    await rachel.act({ type: "submit_problem", text: "Somewhere quiet where we can talk. Not too pricey." });
    s = await rachel.state();
    if (s.mine.followupsPending)
      await rachel.act({ type: "answer_followups", answers: ["Downtown, around $25 each, this Friday at 7."] });
    s = await andy.state();
    expect(JSON.stringify(s)).not.toContain("Somewhere quiet");
    const andyAsked = await andy.act({ type: "submit_problem", text: "I want spicy food and I'm starving, so close by." });
    if (andyAsked.followups?.length) await andy.act({ type: "answer_followups", answers: [] }); // skip

    s = await waitForStage(andy, ["parts", "options"]);
    expect(s.outputs.problem.payload.segments.length).toBeGreaterThan(0);
    expect(s.outputs.problem.payload.contributions).toHaveLength(2);
    expect(JSON.stringify(s)).not.toContain("Somewhere quiet"); // raw text never shared

    // What do we need to agree on? (the AI may decide a decision has no parts)
    if (s.room.stage === "parts") {
      const parts = s.outputs.parts.payload.parts as { id: string; choices: { id: string }[] }[];
      expect(parts.length).toBeGreaterThan(0);
      const first = parts[0].choices[0].id;
      for (const part of parts)
        for (const c of part.choices) await rachel.act({ type: "react_part", choiceId: c.id, value: c.id === first ? "love" : "fine" });
      const hidden = await andy.state();
      expect(hidden.partReactions).toHaveLength(0); // Rachel's reactions hidden until everyone is done
      for (const part of parts)
        for (const c of part.choices) await andy.act({ type: "react_part", choiceId: c.id, value: "fine" });
      s = await waitForStage(andy, "options");
      expect(s.partReactions.length).toBeGreaterThan(0); // revealed together
      expect(s.outputs.agreed.payload.parts[0]).toMatchObject({ status: "agreed", kept: [{ id: first }] });
    }

    // Options
    await rachel.act({ type: "submit_options", texts: ["Quiet Italian bistro"] });
    await andy.act({ type: "submit_options", texts: ["Sichuan place on Main St"] });
    s = await waitForStage(rachel, "pick");
    expect(s.options.some((o: { source: string }) => o.source === "ai")).toBe(true);
    expect(s.outputs.options.payload.contributions).toHaveLength(2);

    // React: Rachel loves 0 and vetoes 1, Andy the reverse; everything else "fine" -> split
    const opts = s.options as { id: string; text: string }[];
    const reactAll = async (p: Person, love: string, no: string) => {
      for (const o of opts)
        await p.act({ type: "react", optionId: o.id, value: o.id === love ? "love" : o.id === no ? "no" : "fine" });
    };
    await reactAll(rachel, opts[0].id, opts[1].id);
    const beforeReveal = await andy.state();
    expect(beforeReveal.reactions.every((r: { member_id: string }) => r.member_id === beforeReveal.me.id)).toBe(true);
    await reactAll(andy, opts[1].id, opts[0].id);

    // Reveal + discuss
    s = await waitForStage(andy, "discuss");
    expect(s.reactions).toHaveLength(opts.length * 2); // everyone's reactions revealed now
    expect(s.outputs.discussion.payload.contributions).toHaveLength(2);
    expect(s.outputs.discussion.payload.question).toBeTruthy();
    await andy.act({ type: "comment", text: "I really need something spicy tonight." });
    s = await rachel.state();
    expect(s.comments).toHaveLength(1);
    await rachel.act({ type: "ready", ready: true });
    await andy.act({ type: "ready", ready: true });

    s = await waitForStage(andy, "compromise");
    expect(s.outputs.recommend.payload.contributions).toHaveLength(2);

    // Andy rejects -> tiebreak
    await andy.act({ type: "respond_compromise", accept: false });
    s = await waitForStage(rachel, "tiebreak");

    // Rachel invites Tess as tiebreaker; Andy invites nobody
    const inv = await rachel.act({ type: "invite", name: "Tess" });
    await tess.api(`/api/invites/${inv.invite.token}`, { displayName: "Tess" });
    const ts = await tess.state();
    expect(ts.me.role).toBe("tiebreaker");
    expect(ts.reactions).toHaveLength(0); // joined after the reveal: can't see reactions
    expect(ts.outputs.problem).toBeTruthy();

    await rachel.act({ type: "tiebreak_done" });
    await andy.act({ type: "tiebreak_done" });
    // Tess picks a third option, so it stays split -> AI final call
    const third = opts.find((o) => o.id !== opts[0].id && o.id !== opts[1].id)!;
    await tess.act({ type: "pick", optionId: third.id });

    s = await waitForStage(rachel, "done");
    expect(s.room.result.method).toBe("ai_final_call");
    expect(s.outputs.final.payload.contributions.length).toBeGreaterThanOrEqual(2);
    expect(s.room.result.optionId).toBeTruthy();
    const decided = s.room.result.optionId as string;

    // Not there yet: Andy narrows to a shortlist -> round 2 with fresh, sharper options
    await expect(tess.act({ type: "narrow", optionIds: [decided] })).rejects.toThrow(/403/); // tiebreakers can't
    await andy.act({ type: "narrow", optionIds: [decided, opts[0].id] });
    s = await waitForStage(rachel, "options");
    expect(s.room.round).toBe(2);
    expect(s.room.result).toBeNull();
    expect(s.outputs.round.payload.mode).toBe("narrow");
    expect(s.outputs.round.payload.question).toBeTruthy();
    expect(s.outputs.round.payload.shortlist).toHaveLength(2);
    expect(s.outputs.problem).toBeTruthy(); // the problem carries over
    expect(s.history).toHaveLength(1);
    expect(s.history[0].result.optionId).toBe(decided);
    expect(s.options).toHaveLength(0);
    await rachel.act({ type: "submit_options", texts: [] });
    await andy.act({ type: "submit_options", texts: [] });
    s = await waitForStage(andy, "pick");
    expect(s.options.length).toBeGreaterThan(0);
    expect(s.options.some((o: { id: string }) => opts.some((p) => p.id === o.id))).toBe(false); // new options
    expect(s.reactions).toHaveLength(0);
    expect(Object.keys(s.mine.reactions)).toHaveLength(0);

    // Or go back to the very beginning
    await rachel.act({ type: "restart" });
    s = await waitForStage(andy, "problem");
    expect(s.room.round).toBe(3);
    expect(s.mine.problem).toBeNull();
    expect(s.outputs.problem).toBeUndefined();
    expect(s.history).toHaveLength(2);
  }, 400000);
});
