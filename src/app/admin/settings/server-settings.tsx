"use client";

/**
 * What the server has and what answers it (#413): the secrets, set or not (never their values,
 * SEC-4); whether the database and TBA answer (ST-8); what config:check finds in each season
 * (TR-10); and the version. Read only: each problem says where to put it right.
 */
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import type { Finding } from "@/config/check/report";
import {
  SET_A_SECRET,
  type Check,
  type CheckState,
  type SeasonCheck,
  type ServerStatus,
} from "@/lib/server-status";
import { cn } from "@/lib/utils";
import { adminFetch } from "../admin-api";
import { panel } from "../styles";

const STATE_LABEL: Record<CheckState, string> = {
  ok: "OK",
  warning: "Warning",
  problem: "Problem",
  "not set": "Not set",
};

function Badge({ good, label }: { good: boolean | null; label: string }) {
  return (
    <span
      className={cn(
        "rounded-full px-2 py-0.5 text-xs font-semibold whitespace-nowrap",
        good === true &&
          "bg-emerald-100 text-emerald-900 dark:bg-emerald-900 dark:text-emerald-100",
        good === null && "bg-amber-100 text-amber-900 dark:bg-amber-900 dark:text-amber-100",
        good === false && "bg-red-100 text-red-900 dark:bg-red-900 dark:text-red-100",
      )}
    >
      {label}
    </span>
  );
}

const goodness = (state: CheckState) =>
  state === "ok" ? true : state === "warning" ? null : false;

function Section({
  id,
  title,
  children,
}: {
  id: string;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section aria-labelledby={id} className={panel}>
      <h2 id={id} className="text-xl font-semibold">
        {title}
      </h2>
      {children}
    </section>
  );
}

function CheckRow({ name, check }: { name: string; check: Check }) {
  return (
    <li className="flex flex-col gap-1">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium">{name}</span>
        <Badge good={goodness(check.state)} label={STATE_LABEL[check.state]} />
      </div>
      <p>{check.detail}</p>
      {check.hint && <p className="text-muted-foreground text-sm">{check.hint}</p>}
    </li>
  );
}

const counted = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

function FindingItem({ folder, finding }: { folder: string; finding: Finding }) {
  const place = `${folder}/${finding.file}.json${finding.line ? `:${finding.line}` : ""}`;
  return (
    <li className="flex flex-col gap-0.5 text-sm">
      <span>
        <span className={cn("font-semibold", finding.severity === "error" && "text-destructive")}>
          {finding.severity === "error" ? "Error" : "Warning"}
        </span>{" "}
        <span className="text-muted-foreground font-mono">{place}</span>{" "}
        <span className="text-muted-foreground">{finding.where}</span>
      </span>
      <span>{finding.message}</span>
      {finding.hint && <span className="text-muted-foreground">{finding.hint}</span>}
    </li>
  );
}

function SeasonItem({ season, active }: { season: SeasonCheck; active: boolean }) {
  const clean = season.errors === 0 && season.warnings === 0;
  const summary = clean
    ? "No errors or warnings."
    : `${counted(season.errors, "error")} and ${counted(season.warnings, "warning")}.`;
  return (
    <li className="flex flex-col gap-1" data-testid={`season-${season.name}`}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium">
          {active ? "The active season" : `Kept season ${season.name}`}{" "}
          <span className="text-muted-foreground font-mono font-normal">{season.folder}/</span>
        </span>
        <Badge
          good={season.errors > 0 ? false : season.warnings > 0 ? null : true}
          label={season.errors > 0 ? "Errors" : season.warnings > 0 ? "Warnings" : "OK"}
        />
      </div>
      <p>{summary}</p>
      {season.skipped.map((s) => (
        <p key={s} className="text-muted-foreground text-sm">
          Not checked: {s}
        </p>
      ))}
      {season.findings.length > 0 && (
        <details open={active && season.errors > 0}>
          <summary className="cursor-pointer text-sm">What config:check finds</summary>
          <ul className="flex flex-col gap-2 pt-2">
            {season.findings.map((f, i) => (
              <FindingItem key={i} folder={season.folder} finding={f} />
            ))}
          </ul>
        </details>
      )}
    </li>
  );
}

export function ServerSettings() {
  const [status, setStatus] = useState<ServerStatus | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(true);

  /** Ask the server; `busy` is already true. */
  const fetchStatus = useCallback(
    () =>
      adminFetch<ServerStatus>("/api/admin/status").then((reply) => {
        setBusy(false);
        if (reply.ok) {
          setStatus(reply.value);
          setMessage(null);
        } else setMessage(reply.message);
      }),
    [],
  );

  useEffect(() => {
    void fetchStatus(); // once as the page opens; the button asks again
  }, [fetchStatus]);

  const again = () => {
    setBusy(true);
    void fetchStatus();
  };

  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="outline" disabled={busy} onClick={again}>
          {busy ? "Checking…" : "Check again"}
        </Button>
        <p role="status" className={cn("text-sm", message && "text-destructive")}>
          {message ?? (busy ? "Asking the server…" : "")}
        </p>
      </div>

      <p className="text-muted-foreground text-sm">
        The event, its join code, the start rules and the field&apos;s orientation are on the{" "}
        <Link href="/admin" className="text-primary underline underline-offset-4">
          admin page
        </Link>
        , and apply at once.
      </p>

      {status && (
        <>
          <Section id="secrets-heading" title="Secrets">
            <ul className="flex flex-col gap-2">
              {status.secrets.map((s) => (
                <li key={s.name} className="flex flex-wrap items-center gap-2">
                  <code className="font-mono">{s.name}</code>
                  <Badge good={s.set} label={s.set ? "Set" : "Not set"} />
                </li>
              ))}
            </ul>
            <p className="text-muted-foreground text-sm">
              SPOT never shows a secret&apos;s value, here or anywhere. {SET_A_SECRET}
            </p>
          </Section>

          <Section id="connections-heading" title="Connections">
            <ul className="flex flex-col gap-3">
              <CheckRow name="Database" check={status.database} />
              <CheckRow name="The Blue Alliance" check={status.tba} />
            </ul>
          </Section>

          <Section id="seasons-heading" title="Seasons">
            <p className="text-sm">
              Scouting uses the active season. An event from a year with a kept season of that name,
              such as <span className="font-mono">config/seasons/2025/</span>, is analyzed with that
              season&apos;s files. <span className="font-mono">npm run config:check</span> finds the
              same, with each finding&apos;s place in its file.
            </p>
            <ul className="flex flex-col gap-3">
              {status.seasons.map((season, i) => (
                <SeasonItem key={season.name} season={season} active={i === 0} />
              ))}
            </ul>
          </Section>

          <Section id="version-heading" title="Version">
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
              <dt className="text-muted-foreground">SPOT</dt>
              <dd>{status.version}</dd>
              <dt className="text-muted-foreground">Build</dt>
              <dd className="font-mono">{status.build ?? "development (next dev)"}</dd>
            </dl>
          </Section>
        </>
      )}
    </>
  );
}
