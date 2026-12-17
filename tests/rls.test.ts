/**
 * Privacy test against a real Supabase project (with the migration applied).
 * Creates two throwaway users, Rachel and Andy, in one room, and checks that
 * neither can read the other's private entries or picks before reveal.
 *
 * Needs NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY and
 * SUPABASE_SERVICE_ROLE_KEY in .env.local. Skipped if they're missing.
 * Run: npm run test:rls
 */
import { config } from "dotenv";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { randomUUID } from "node:crypto";

config({ path: ".env.local" });
const URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const ANON = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const SERVICE = process.env.SUPABASE_SERVICE_ROLE_KEY;
const enabled = !!(URL && ANON && SERVICE && !URL.includes("placeholder"));

describe.skipIf(!enabled)("RLS privacy", () => {
  const admin = enabled ? createClient(URL!, SERVICE!, { auth: { persistSession: false } }) : (null as never);
  const run = randomUUID().slice(0, 8);
  const password = `pw-${randomUUID()}`;
  let rachel: SupabaseClient, andy: SupabaseClient, outsider: SupabaseClient;
  const userIds: string[] = [];
  let roomId = "";
  let rMember = "", aMember = "";
  let optA = "", optB = "";

  async function makeUser(name: string) {
    const email = `rls-${name}-${run}@example.test`;
    const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
    if (error) throw error;
    userIds.push(data.user.id);
    const c = createClient(URL!, ANON!, { auth: { persistSession: false } });
    const { error: e2 } = await c.auth.signInWithPassword({ email, password });
    if (e2) throw e2;
    return { client: c, id: data.user.id };
  }

  beforeAll(async () => {
    const r = await makeUser("rachel");
    const a = await makeUser("andy");
    const o = await makeUser("outsider");
    rachel = r.client;
    andy = a.client;
    outsider = o.client;

    const { data: room, error: roomErr } = await admin
      .from("rooms")
      .insert({ title: "RLS test", created_by: r.id, mode: "live", add_policy: "direct", options_source: "fill", stage: "problem" })
      .select("id")
      .single();
    if (roomErr) throw roomErr;
    roomId = room!.id;
    const { data: ms } = await admin
      .from("members")
      .insert([
        { room_id: roomId, user_id: r.id, display_name: "Rachel", role: "creator", color: 0 },
        { room_id: roomId, user_id: a.id, display_name: "Andy", role: "member", color: 1 },
      ])
      .select("id, display_name");
    if (!ms) throw new Error("member insert failed");
    rMember = ms!.find((m) => m.display_name === "Rachel")!.id;
    aMember = ms!.find((m) => m.display_name === "Andy")!.id;

    await admin.from("problem_entries").insert([
      { room_id: roomId, member_id: rMember, text: "rachel secret" },
      { room_id: roomId, member_id: aMember, text: "andy secret" },
    ]);
    await admin.from("option_submissions").insert([
      { room_id: roomId, member_id: rMember, text: "rachel option" },
      { room_id: roomId, member_id: aMember, text: "andy option" },
    ]);
    const { data: opts } = await admin
      .from("options")
      .insert([
        { room_id: roomId, position: 0, text: "A", source: rMember },
        { room_id: roomId, position: 1, text: "B", source: aMember },
      ])
      .select("id, text");
    optA = opts!.find((o) => o.text === "A")!.id;
    optB = opts!.find((o) => o.text === "B")!.id;
    await admin.from("picks").insert([
      { room_id: roomId, member_id: rMember, option_id: optA, round: 1 },
      { room_id: roomId, member_id: aMember, option_id: optB, round: 1 },
    ]);
    const { error: reactErr } = await admin.from("reactions").insert([
      { room_id: roomId, member_id: rMember, option_id: optA, value: "love" },
      { room_id: roomId, member_id: aMember, option_id: optA, value: "no" },
    ]);
    if (reactErr) throw reactErr;
  });

  afterAll(async () => {
    if (roomId) await admin.from("rooms").delete().eq("id", roomId);
    for (const id of userIds) await admin.auth.admin.deleteUser(id);
  });

  it("each person sees only their own problem entry", async () => {
    const { data: r } = await rachel.from("problem_entries").select("text").eq("room_id", roomId);
    const { data: a } = await andy.from("problem_entries").select("text").eq("room_id", roomId);
    expect(r!.map((x) => x.text)).toEqual(["rachel secret"]);
    expect(a!.map((x) => x.text)).toEqual(["andy secret"]);
  });

  it("each person sees only their own option submissions", async () => {
    const { data: a } = await andy.from("option_submissions").select("text").eq("room_id", roomId);
    expect(a!.map((x) => x.text)).toEqual(["andy option"]);
  });

  it("picks and reactions are hidden until reveal, then visible", async () => {
    const { data: before } = await andy.from("picks").select("member_id").eq("room_id", roomId);
    expect(before!.map((p) => p.member_id)).toEqual([aMember]);
    const { data: rBefore } = await andy.from("reactions").select("member_id").eq("room_id", roomId);
    expect(rBefore!.map((p) => p.member_id)).toEqual([aMember]);

    await admin.from("rooms").update({ stage: "compromise", picks_revealed_at: new Date().toISOString() }).eq("id", roomId);
    const { data: after } = await andy.from("picks").select("member_id").eq("room_id", roomId);
    expect(after!.map((p) => p.member_id).sort()).toEqual([rMember, aMember].sort());
    const { data: rAfter } = await andy.from("reactions").select("member_id").eq("room_id", roomId);
    expect(rAfter!.map((p) => p.member_id).sort()).toEqual([rMember, aMember].sort());
  });

  it("problem entries stay private even after reveal", async () => {
    const { data } = await andy.from("problem_entries").select("text").eq("room_id", roomId);
    expect(data!.map((x) => x.text)).toEqual(["andy secret"]);
  });

  it("outsiders see nothing", async () => {
    const { data: rooms } = await outsider.from("rooms").select("id").eq("id", roomId);
    const { data: picks } = await outsider.from("picks").select("member_id").eq("room_id", roomId);
    const { data: reactions } = await outsider.from("reactions").select("member_id").eq("room_id", roomId);
    expect(rooms).toEqual([]);
    expect(picks).toEqual([]);
    expect(reactions).toEqual([]);
  });

  it("members can't write directly (server only)", async () => {
    const { error } = await andy.from("picks").update({ option_id: optA }).eq("member_id", aMember);
    const { data } = await admin.from("picks").select("option_id").eq("member_id", aMember).single();
    expect(error || data!.option_id === optB).toBeTruthy();
    expect(data!.option_id).toBe(optB);
    await andy.from("reactions").update({ value: "love" }).eq("member_id", aMember);
    const { data: react } = await admin.from("reactions").select("value").eq("member_id", aMember).single();
    expect(react!.value).toBe("no");
    const { error: stageErr } = await andy.from("rooms").update({ stage: "done" }).eq("id", roomId);
    const { data: room } = await admin.from("rooms").select("stage").eq("id", roomId).single();
    expect(stageErr || room!.stage === "compromise").toBeTruthy();
    expect(room!.stage).toBe("compromise");
  });
});
