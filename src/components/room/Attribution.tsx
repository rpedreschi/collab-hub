"use client";
import { useState } from "react";
import type { Contribution, Segment } from "@/lib/types";
import { colorFor } from "./colors";

export type MemberLite = { id: string; display_name: string; color: number };

/** Colored dots for the members a piece of text came from. */
export function Dots({ ids, members }: { ids: string[]; members: MemberLite[] }) {
  return (
    <span className="ml-1 inline-flex gap-0.5 align-middle">
      {ids.map((id) => {
        const m = members.find((x) => x.id === id);
        if (!m) return null;
        return (
          <span
            key={id}
            title={m.display_name}
            className="inline-block h-2.5 w-2.5 rounded-full"
            style={{ background: colorFor(m.color).solid }}
          />
        );
      })}
    </span>
  );
}

/** AI text with each segment highlighted in its contributors' colors. */
export function AttributedText({ segments, members }: { segments: Segment[]; members: MemberLite[] }) {
  return (
    <p className="leading-relaxed">
      {segments.map((s, i) => {
        const solo = s.memberIds.length === 1 ? members.find((m) => m.id === s.memberIds[0]) : null;
        const style = solo
          ? { background: colorFor(solo.color).soft, boxDecorationBreak: "clone" as const }
          : s.memberIds.length > 1
            ? { background: "#f5f5f4", boxDecorationBreak: "clone" as const }
            : undefined;
        return (
          <span key={i}>
            <span className="rounded px-0.5" style={style}>
              {s.text}
            </span>
            <Dots ids={s.memberIds} members={members} /> </span>
        );
      })}
    </p>
  );
}

/** Legend + per-person "what we kept from your input". */
export function Contributions({
  contributions,
  members,
  meId,
  missing = [],
}: {
  contributions: Contribution[];
  members: MemberLite[];
  meId: string;
  missing?: string[];
}) {
  const [open, setOpen] = useState(false);
  const mine = contributions.find((c) => c.memberId === meId);
  return (
    <div className="mt-3 space-y-2 border-t border-stone-100 pt-3 text-sm">
      <div className="flex flex-wrap gap-x-3 gap-y-1">
        {members.map((m) => (
          <span key={m.id} className="inline-flex items-center gap-1 text-stone-600">
            <span className="h-2.5 w-2.5 rounded-full" style={{ background: colorFor(m.color).solid }} />
            {m.display_name}
          </span>
        ))}
        <span className="inline-flex items-center gap-1 text-stone-500">
          <span className="h-2.5 w-2.5 rounded-full bg-stone-300" /> shared
        </span>
      </div>
      {mine && (
        <p className="rounded-lg bg-stone-50 p-2 text-stone-700">
          <b>From you:</b> {mine.kept}
        </p>
      )}
      {missing.length > 0 && (
        <p className="text-stone-500">
          Didn&apos;t answer in time: {missing.map((id) => members.find((m) => m.id === id)?.display_name ?? "someone").join(", ")}
        </p>
      )}
      <button className="text-stone-500 underline" onClick={() => setOpen(!open)}>
        {open ? "Hide" : "Show"} how each person shaped this
      </button>
      {open && (
        <ul className="space-y-2">
          {contributions.map((c) => {
            const m = members.find((x) => x.id === c.memberId);
            if (!m) return null;
            return (
              <li key={c.memberId} className="rounded-lg p-2" style={{ background: colorFor(m.color).soft }}>
                <div className="font-medium" style={{ color: colorFor(m.color).solid }}>
                  {m.display_name}
                </div>
                <div className="text-stone-700">{c.kept}</div>
                {c.points.length > 0 && (
                  <ul className="mt-1 list-disc pl-5 text-stone-600">
                    {c.points.map((p, i) => (
                      <li key={i}>{p}</li>
                    ))}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
