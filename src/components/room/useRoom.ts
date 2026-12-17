"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { RealtimeChannel } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/client";
import type { RoomState } from "@/lib/state";

export type Action = { type: string; [k: string]: unknown };

const TABLES_WITH_ROOM_ID = [
  "members",
  "submissions",
  "ai_outputs",
  "options",
  "invites",
  "nominations",
  "compromise_responses",
  "reactions",
  "part_reactions",
  "comments",
];

/** Loads room state, keeps it live with Realtime, and tracks presence/typing. */
export function useRoom(roomId: string) {
  const [state, setState] = useState<RoomState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [online, setOnline] = useState<string[]>([]);
  const [typing, setTyping] = useState<string[]>([]);
  const presence = useRef<RealtimeChannel | null>(null);
  const typingTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const refetchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const load = useCallback(async () => {
    const res = await fetch(`/api/rooms/${roomId}`, { cache: "no-store" });
    const body = await res.json();
    if (!res.ok) setError(body.error ?? "Couldn't load the room.");
    else {
      setError(null);
      setState(body);
    }
  }, [roomId]);

  // Debounce bursts of realtime events into one refetch.
  const scheduleLoad = useCallback(() => {
    if (refetchTimer.current) clearTimeout(refetchTimer.current);
    refetchTimer.current = setTimeout(load, 250);
  }, [load]);

  useEffect(() => {
    // Initial fetch; setState happens after the network call, not synchronously.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  // Postgres changes (RLS-filtered by Supabase Realtime).
  useEffect(() => {
    const supabase = createClient();
    let ch = supabase
      .channel(`db:${roomId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "rooms", filter: `id=eq.${roomId}` }, scheduleLoad)
      .on("postgres_changes", { event: "*", schema: "public", table: "nomination_votes" }, scheduleLoad);
    for (const table of TABLES_WITH_ROOM_ID)
      ch = ch.on("postgres_changes", { event: "*", schema: "public", table, filter: `room_id=eq.${roomId}` }, scheduleLoad);
    ch.subscribe();
    // Safety net in case a realtime event is missed (phones sleeping etc.).
    const poll = setInterval(load, 30000);
    const onFocus = () => load();
    window.addEventListener("focus", onFocus);
    return () => {
      supabase.removeChannel(ch);
      clearInterval(poll);
      window.removeEventListener("focus", onFocus);
    };
  }, [roomId, load, scheduleLoad]);

  // Presence: who's here and who's typing.
  const meId = state?.me.id;
  useEffect(() => {
    if (!meId) return;
    const supabase = createClient();
    const ch = supabase.channel(`presence:${roomId}`, { config: { presence: { key: meId } } });
    ch.on("presence", { event: "sync" }, () => {
      const s = ch.presenceState<{ typing: boolean }>();
      setOnline(Object.keys(s));
      setTyping(Object.entries(s).filter(([id, metas]) => id !== meId && metas.some((m) => m.typing)).map(([id]) => id));
    }).subscribe(async (status) => {
      if (status === "SUBSCRIBED") await ch.track({ typing: false });
    });
    presence.current = ch;
    return () => {
      supabase.removeChannel(ch);
      presence.current = null;
    };
  }, [roomId, meId]);

  const noteTyping = useCallback(() => {
    const ch = presence.current;
    if (!ch) return;
    if (!typingTimer.current) ch.track({ typing: true });
    else clearTimeout(typingTimer.current);
    typingTimer.current = setTimeout(() => {
      ch.track({ typing: false });
      typingTimer.current = null;
    }, 2500);
  }, []);

  const act = useCallback(
    async (action: Action): Promise<{ ok: boolean; data?: Record<string, unknown>; error?: string }> => {
      const res = await fetch(`/api/rooms/${roomId}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(action),
      });
      const data = await res.json().catch(() => ({}));
      await load();
      return res.ok ? { ok: true, data } : { ok: false, error: data.error ?? "Something went wrong." };
    },
    [roomId, load],
  );

  return { state, error, online, typing, act, noteTyping, reload: load };
}
