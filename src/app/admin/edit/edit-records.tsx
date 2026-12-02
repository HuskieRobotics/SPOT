"use client";

/**
 * An event's records (#410, #414; AD-10 to AD-16, SEC-6a): filters, each record with its flag, its
 * actions and the admin's edits, the robots nobody scouted, and merging a scouter added twice.
 * Every edit is confirmed by the server and then the list is read again, because deleting,
 * promoting or moving one record changes which of its robot's others counts.
 */
import { useCallback, useEffect, useId, useState } from "react";
import { Button } from "@/components/ui/button";
import type { Action, SpotEvent } from "@/data/types";
import {
  actionCounts,
  filterRows,
  filterUnscouted,
  NO_FILTERS,
  SOURCE_LABELS,
  type EditFilters,
  type EditRow,
  type MatchChoice,
  type UnscoutedRow,
} from "@/edit/records";
import { cn } from "@/lib/utils";
import { adminFetch } from "../admin-api";
import { field, panel } from "../styles";

interface Listing {
  event: { _id: string; code: string };
  rows: EditRow[];
  unscouted: UnscoutedRow[];
  matches: MatchChoice[];
}

/** Where a corrected record goes (#414). */
interface Target {
  level: MatchChoice["level"];
  matchNumber: number;
  team: string;
}

type Message = { text: string; error: boolean } | null;

const MAX_REASON = 300;

const FILTERS: { key: keyof EditFilters; label: string; placeholder: string; numeric?: true }[] = [
  { key: "scouter", label: "Scouter", placeholder: "Name or student ID" },
  { key: "match", label: "Match", placeholder: "12", numeric: true },
  { key: "team", label: "Team", placeholder: "3061" },
];

/** "Qual 12, team 3061", as a row is named in messages and confirmations. */
const named = (r: EditRow) => `${r.match}, team ${r.team}`;
const records = (n: number) => `${n} ${n === 1 ? "record" : "records"}`;
const scouterOf = (r: EditRow) => r.scouterName ?? r.scouterId ?? "no scouter";
const when = (ms: number) =>
  new Date(ms).toLocaleString([], {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });

export function EditRecords() {
  const [events, setEvents] = useState<SpotEvent[]>([]);
  const [listing, setListing] = useState<Listing | null>(null);
  const [filters, setFilters] = useState<EditFilters>(NO_FILTERS);
  const [message, setMessage] = useState<Message>(null);
  const [busy, setBusy] = useState(false);
  const id = useId();

  const load = useCallback(
    (eventId?: string) =>
      adminFetch<Listing>(
        `/api/admin/performances${eventId ? `?event=${encodeURIComponent(eventId)}` : ""}`,
      ).then((reply) => {
        if (reply.ok) setListing(reply.value);
        else setMessage({ text: reply.message, error: true });
        return reply.ok;
      }),
    [],
  );

  useEffect(() => {
    void adminFetch<SpotEvent[]>("/api/admin/events").then((reply) => {
      if (reply.ok) setEvents(reply.value);
    });
    void load();
  }, [load]);

  /** Run an edit, say what happened, and read the list again. */
  const edit = async (
    row: EditRow,
    request: () => ReturnType<typeof adminFetch>,
    done: string,
  ): Promise<boolean> => {
    setBusy(true);
    setMessage(null);
    const reply = await request();
    if (reply.ok)
      setMessage({
        text: done.includes("{}") ? done.replace("{}", named(row)) : `${done} ${named(row)}.`,
        error: false,
      });
    else setMessage({ text: reply.message, error: true });
    if (listing) await load(listing.event._id);
    setBusy(false);
    return reply.ok;
  };

  const path = (row: EditRow) => `/api/admin/performances/${row.id}`;
  const actions = {
    flag: (row: EditRow, reason: string) =>
      edit(row, () => adminFetch(path(row), { action: "flag", reason }), "Flagged"),
    unflag: (row: EditRow) =>
      edit(row, () => adminFetch(path(row), { action: "unflag" }), "Cleared the flag on"),
    promote: (row: EditRow) =>
      edit(row, () => adminFetch(path(row), { action: "promote" }), "Analysis now uses"),
    correct: (row: EditRow, to: Target, name: string) =>
      edit(row, () => adminFetch(path(row), { action: "correct", ...to }), `Moved {} to ${name}.`),
    remove: (row: EditRow) => {
      const ok = window.confirm(
        `Delete ${named(row)}, scouted by ${scouterOf(row)}? Analysis stops using it at once.`,
      );
      if (!ok) return Promise.resolve(false);
      return edit(row, () => adminFetch(path(row), undefined, "DELETE"), "Deleted");
    },
  };

  const rows = listing ? filterRows(listing.rows, filters) : [];
  const unscouted = listing ? filterUnscouted(listing.unscouted, filters) : [];

  return (
    <>
      <section aria-label="Choose records" className={panel}>
        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor={`${id}-event`} className="font-medium">
            Event
          </label>
          <select
            id={`${id}-event`}
            className={field}
            value={listing?.event._id ?? ""}
            onChange={(e) => {
              setMessage(null);
              void load(e.target.value);
            }}
          >
            {!listing && <option value="">Loading…</option>}
            {events.map((e) => (
              <option key={e._id} value={e._id}>
                {e.code}
              </option>
            ))}
          </select>
        </div>
        <div className="grid gap-2 sm:grid-cols-3">
          {FILTERS.map(({ key, label, placeholder, numeric }) => (
            <div key={key} className="flex flex-col gap-1 text-sm">
              <label htmlFor={`${id}-${key}`}>{label}</label>
              <input
                id={`${id}-${key}`}
                className={field}
                value={filters[key]}
                onChange={(e) => setFilters({ ...filters, [key]: e.target.value })}
                inputMode={numeric ? "numeric" : undefined}
                placeholder={placeholder}
              />
            </div>
          ))}
        </div>
      </section>

      <p role="status" className={cn("min-h-6", message?.error && "text-destructive")}>
        {message?.text}
      </p>

      {listing && (
        <p data-testid="record-count" className="text-muted-foreground text-sm">
          {rows.length === listing.rows.length
            ? `${records(rows.length)} at ${listing.event.code}, newest first.`
            : `${rows.length} of ${records(listing.rows.length)} at ${listing.event.code}.`}
        </p>
      )}

      {listing && (
        <section aria-labelledby={`${id}-unscouted`} className={panel}>
          <h2 id={`${id}-unscouted`} className="text-xl font-semibold">
            Not scouted
          </h2>
          {listing.unscouted.length === 0 ? (
            <p className="text-muted-foreground text-sm">
              {listing.matches.length === 0
                ? "This event has no schedule, so SPOT can't tell which robots were missed."
                : listing.rows.length === 0
                  ? "No match has a record yet. Missed robots show here once one does."
                  : "Every robot in every match played so far has a record."}
            </p>
          ) : (
            <>
              <p className="text-muted-foreground text-sm">
                Robots the schedule puts in a match with no record for them, latest match first, up
                to the current match or the last one with a record.
              </p>
              {unscouted.length === 0 ? (
                <p className="text-sm">None matches the filters.</p>
              ) : (
                <ul aria-label="Robots not scouted" className="flex flex-col gap-1">
                  {unscouted.map((u) => (
                    <li
                      key={`${u.level}:${u.matchNumber}:${u.team}`}
                      className={cn(
                        "border-l-4 pl-2",
                        u.alliance === "red" ? "border-l-alliance-red" : "border-l-alliance-blue",
                      )}
                    >
                      {u.match} · {u.team}{" "}
                      <span className="text-muted-foreground text-sm">
                        {u.alliance === "red" ? "Red" : "Blue"}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
        </section>
      )}

      <ul aria-label="Records" className="flex flex-col gap-3">
        {rows.map((row) => (
          <RecordItem
            key={row.id}
            row={row}
            busy={busy}
            actions={actions}
            matches={listing?.matches ?? []}
          />
        ))}
      </ul>

      <MergeScouters onMerged={() => listing && load(listing.event._id)} />
    </>
  );
}

interface RecordActions {
  flag: (row: EditRow, reason: string) => Promise<boolean>;
  unflag: (row: EditRow) => Promise<boolean>;
  promote: (row: EditRow) => Promise<boolean>;
  correct: (row: EditRow, to: Target, name: string) => Promise<boolean>;
  remove: (row: EditRow) => Promise<boolean>;
}

function RecordItem({
  row,
  busy,
  actions,
  matches,
}: {
  row: EditRow;
  busy: boolean;
  actions: RecordActions;
  matches: MatchChoice[];
}) {
  const [editing, setEditing] = useState<"flag" | "correct" | null>(null);
  const [reason, setReason] = useState("");
  const id = useId();
  const notes = [
    row.correctedFrom &&
      `Corrected by an admin: scouted as ${row.correctedFrom.match}, team ${row.correctedFrom.team}`,
    row.source !== "app" && SOURCE_LABELS[row.source],
    row.coverage === "partial" && "Covers part of the match",
    row.superseded && "Replaced by another record for this robot: analysis does not use it",
  ].filter(Boolean);

  return (
    <li
      aria-label={named(row)}
      className={cn(
        "bg-card flex flex-col gap-2 rounded-lg border border-l-4 p-3",
        row.alliance === "red" && "border-l-alliance-red",
        row.alliance === "blue" && "border-l-alliance-blue",
        row.superseded && "opacity-75",
      )}
    >
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span className="text-lg font-semibold">
          {row.match} · {row.team}
        </span>
        {row.alliance && (
          <span className="text-muted-foreground text-sm">
            {row.alliance === "red" ? "Red" : "Blue"}
          </span>
        )}
        <span>{scouterOf(row)}</span>
        <span className="text-muted-foreground text-sm">{when(row.submittedAt)}</span>
      </div>
      {notes.length > 0 && <p className="text-muted-foreground text-sm">{notes.join(" · ")}</p>}
      {row.flag.flagged && (
        <p className="rounded-md border-l-4 border-l-amber-500 bg-amber-500/10 px-2 py-1 text-sm">
          <span className="font-medium">
            {row.flag.source === "machine" ? "Flagged automatically" : "Flagged by an admin"}
          </span>
          {row.flag.reason ? `: ${row.flag.reason}` : "."}
        </p>
      )}

      {editing === "correct" ? (
        <CorrectForm
          row={row}
          matches={matches}
          busy={busy}
          onCancel={() => setEditing(null)}
          onMove={(to, name) =>
            void actions.correct(row, to, name).then((ok) => ok && setEditing(null))
          }
        />
      ) : editing === "flag" ? (
        <form
          className="flex flex-col gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void actions.flag(row, reason).then((ok) => ok && setEditing(null));
          }}
        >
          <div className="flex flex-col gap-1 text-sm">
            <label htmlFor={`${id}-reason`}>
              Why it needs review (optional). Anyone can read this, so don’t name a scouter.
            </label>
            <input
              id={`${id}-reason`}
              className={field}
              value={reason}
              maxLength={MAX_REASON}
              onChange={(e) => setReason(e.target.value)}
              // The admin just opened this form: the reason is their next step (NF-9).
              // eslint-disable-next-line jsx-a11y/no-autofocus
              autoFocus
            />
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" size="sm" disabled={busy}>
              Flag for review
            </Button>
            <Button type="button" size="sm" variant="outline" onClick={() => setEditing(null)}>
              Cancel
            </Button>
          </div>
        </form>
      ) : (
        <div className="flex flex-wrap gap-2">
          {row.flag.flagged ? (
            <Button size="sm" variant="outline" disabled={busy} onClick={() => actions.unflag(row)}>
              Clear flag
            </Button>
          ) : (
            <Button size="sm" variant="outline" disabled={busy} onClick={() => setEditing("flag")}>
              Flag
            </Button>
          )}
          {row.superseded && (
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => actions.promote(row)}
            >
              Use this record
            </Button>
          )}
          {matches.length > 0 && (
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => setEditing("correct")}
            >
              Correct match or team
            </Button>
          )}
          <Button
            size="sm"
            variant="destructive"
            disabled={busy}
            onClick={() => actions.remove(row)}
          >
            Delete
          </Button>
        </div>
      )}

      <Actions row={row} />
    </li>
  );
}

const matchKeyOf = (m: { level: string; number: number }) => `${m.level}:${m.number}`;

/**
 * #414: move a record to the match and team its scouter really watched. Only the schedule's
 * matches, and only the robots in the chosen one, can be picked.
 */
function CorrectForm({
  row,
  matches,
  busy,
  onCancel,
  onMove,
}: {
  row: EditRow;
  matches: MatchChoice[];
  busy: boolean;
  onCancel: () => void;
  onMove: (to: Target, name: string) => void;
}) {
  const id = useId();
  const [matchKey, setMatchKey] = useState(
    matchKeyOf({ level: row.level, number: row.matchNumber }),
  );
  const match = matches.find((m) => matchKeyOf(m) === matchKey) ?? matches[0];
  const robots = [
    ...match.red.map((team) => ({ team, alliance: "Red" })),
    ...match.blue.map((team) => ({ team, alliance: "Blue" })),
  ];
  const [team, setTeam] = useState<string>(row.team);
  const chosen = robots.some((r) => r.team === team) ? team : (robots[0]?.team ?? "");
  const same = match.level === row.level && match.number === row.matchNumber && chosen === row.team;
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        onMove(
          { level: match.level, matchNumber: match.number, team: chosen },
          `${match.match}, team ${chosen}`,
        );
      }}
    >
      <p className="text-sm">
        Move this record to the robot its scouter really watched. Both robots&apos; records are
        sorted again, and the record keeps what it said before.
      </p>
      <div className="flex flex-wrap gap-3 text-sm">
        <div className="flex flex-col gap-1">
          <label htmlFor={`${id}-match`}>Match</label>
          <select
            id={`${id}-match`}
            className={field}
            value={matchKeyOf(match)}
            onChange={(e) => setMatchKey(e.target.value)}
          >
            {matches.map((m) => (
              <option key={matchKeyOf(m)} value={matchKeyOf(m)}>
                {m.match}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor={`${id}-team`}>Team</label>
          <select
            id={`${id}-team`}
            className={field}
            value={chosen}
            onChange={(e) => setTeam(e.target.value)}
          >
            {robots.map((r) => (
              <option key={r.team} value={r.team}>
                {r.team} ({r.alliance})
              </option>
            ))}
          </select>
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="sm" disabled={busy || same || chosen === ""}>
          Move record
        </Button>
        <Button type="button" size="sm" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

interface ScouterChoice {
  id: string;
  name: string;
  legacy: boolean;
  aliases: string[];
}

const choiceLabel = (s: ScouterChoice) => `${s.name} (${s.id})${s.legacy ? " · from v5" : ""}`;

/**
 * SEC-6, SEC-6a (#414): merge a scouter added twice under two IDs. The second ID becomes an alias
 * of the first, so its records show the first's name; no record is rewritten.
 */
function MergeScouters({ onMerged }: { onMerged: () => unknown }) {
  const id = useId();
  const [scouters, setScouters] = useState<ScouterChoice[] | null>(null);
  const [keep, setKeep] = useState("");
  const [merge, setMerge] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<Message>(null);

  const read = useCallback(
    () =>
      adminFetch<{ scouters: ScouterChoice[] }>("/api/admin/scouters?all=1").then((reply) => {
        if (reply.ok) setScouters(reply.value.scouters);
        else setMessage({ text: reply.message, error: true });
      }),
    [],
  );
  useEffect(() => {
    void read();
  }, [read]);

  const byId = (x: string) => scouters?.find((s) => s.id === x);
  const run = async () => {
    const kept = byId(keep);
    const gone = byId(merge);
    if (!kept || !gone) return;
    const ok = window.confirm(
      `Merge ${choiceLabel(gone)} into ${choiceLabel(kept)}? Records scouted as ${gone.id} will show ${kept.name}, and ${gone.id} leaves the roster. This page can't undo it.`,
    );
    if (!ok) return;
    setBusy(true);
    const reply = await adminFetch("/api/admin/scouters", { action: "merge", keep, merge });
    setBusy(false);
    if (!reply.ok) {
      setMessage({ text: reply.message, error: true });
      return;
    }
    setMessage({ text: `Merged ${choiceLabel(gone)} into ${kept.name}.`, error: false });
    setMerge("");
    await read();
    await onMerged();
  };

  // min-w-0 and w-full: an option as long as a v5 name and its ID must not widen the page.
  const select = (key: string, label: string, value: string, set: (v: string) => void) => (
    <div className="flex min-w-0 flex-col gap-1 text-sm">
      <label htmlFor={`${id}-${key}`}>{label}</label>
      <select
        id={`${id}-${key}`}
        className={cn(field, "w-full min-w-0")}
        value={value}
        onChange={(e) => set(e.target.value)}
      >
        <option value="">Choose a scouter</option>
        {(scouters ?? []).map((s) => (
          <option key={s.id} value={s.id}>
            {choiceLabel(s)}
          </option>
        ))}
      </select>
    </div>
  );

  return (
    <section aria-labelledby={`${id}-heading`} className={panel}>
      <h2 id={`${id}-heading`} className="text-xl font-semibold">
        Merge scouters
      </h2>
      <p className="text-muted-foreground text-sm">
        For someone added twice, under two student IDs, or a v5 name and their student ID. The
        second becomes another ID of the first: their records keep the ID they were scouted under
        and show the first&apos;s name. To fix a misspelled name, use the roster on the admin page.
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        {select("keep", "Keep", keep, setKeep)}
        {select("merge", "Merge into it", merge, setMerge)}
      </div>
      <div>
        <Button
          variant="outline"
          disabled={busy || !keep || !merge || keep === merge}
          onClick={() => void run()}
        >
          Merge
        </Button>
      </div>
      {/* Not role="status": the page's own status line is the one status (AD-14's messages). */}
      <p
        aria-live="polite"
        data-testid="merge-message"
        className={cn("min-h-5 text-sm", message?.error && "text-destructive")}
      >
        {message?.text}
      </p>
    </section>
  );
}

/** AD-13: the record's actions in order, then a count of each; read when first opened. */
function Actions({ row }: { row: EditRow }) {
  const [actions, setActions] = useState<Action[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  return (
    <details
      onToggle={(e) => {
        if (!e.currentTarget.open || actions) return;
        void adminFetch<{ actions: Action[] }>(`/api/admin/performances/${row.id}`).then((reply) =>
          reply.ok ? setActions(reply.value.actions) : setError(reply.message),
        );
      }}
    >
      <summary className="cursor-pointer text-sm">
        {row.actionCount === 1 ? "1 action" : `${row.actionCount} actions`}
      </summary>
      {error && <p className="text-destructive text-sm">{error}</p>}
      {actions && actions.length === 0 && (
        <p className="text-muted-foreground text-sm">No actions recorded.</p>
      )}
      {actions && actions.length > 0 && (
        <div className="grid gap-3 pt-2 text-sm sm:grid-cols-2">
          <ol aria-label="Actions in order" className="list-decimal pl-6">
            {actions.map((a, i) => (
              <li key={i}>{a.id}</li>
            ))}
          </ol>
          <ul aria-label="Count of each action">
            {actionCounts(actions).map(([id, count]) => (
              <li key={id}>
                {id}: {count}
              </li>
            ))}
          </ul>
        </div>
      )}
    </details>
  );
}
