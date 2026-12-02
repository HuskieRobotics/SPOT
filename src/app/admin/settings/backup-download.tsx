"use client";

/**
 * Downloading a backup (#449, ST-15): everything in SPOT's database in one file, for an admin at
 * an event to keep on a laptop with no terminal. The same file `npm run backup` writes and
 * `npm run restore` reads. It holds scouters' names, so it is the admin's alone, on a demo too.
 */
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { ADMIN_BACKUP_API } from "@/auth/admin-paths";
import { cn } from "@/lib/utils";
import { panel } from "../styles";
import { useSignedIn } from "./use-signed-in";

export function BackupDownload() {
  const signedIn = useSignedIn();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);

  async function download() {
    setBusy(true);
    setMessage(null);
    try {
      const response = await fetch(ADMIN_BACKUP_API, { cache: "no-store" });
      if (!response.ok) {
        const reply = (await response.json().catch(() => ({}))) as { message?: string };
        setMessage({ text: reply.message ?? "The server could not make a backup.", error: true });
        return;
      }
      const name =
        /filename="([^"]+)"/.exec(response.headers.get("content-disposition") ?? "")?.[1] ??
        "spot-backup.json.gz";
      const blob = await response.blob();
      const link = document.createElement("a");
      link.href = URL.createObjectURL(blob);
      link.download = name;
      link.click();
      URL.revokeObjectURL(link.href);
      setMessage({ text: `Downloaded ${name}.` });
    } catch {
      setMessage({ text: "The server cannot be reached.", error: true });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="backup-heading" className={panel}>
      <h2 id="backup-heading" className="text-xl font-semibold">
        Backup
      </h2>
      <p className="text-sm">
        Everything in SPOT&apos;s database in one file: every event, record, schedule, scouter and
        setting. At an event, download one at the end of each day and keep it on a laptop. It holds
        scouters&apos; names, so keep it out of shared folders and out of the repository.{" "}
        <code className="font-mono">npm run restore</code> puts it into a new database (
        <code className="font-mono">deploy/README.md</code>, &ldquo;Backups&rdquo;).
      </p>
      {signedIn === false && (
        <p data-testid="backup-admin-only" className="text-muted-foreground text-sm">
          Only the demo&apos;s own admin can download a backup: it holds every name visitors
          entered.
        </p>
      )}
      {signedIn && (
        <div className="flex flex-wrap items-center gap-3">
          <Button variant="outline" disabled={busy} onClick={() => void download()}>
            {busy ? "Making a backup…" : "Download a backup"}
          </Button>
          <p role="status" className={cn("text-sm", message?.error && "text-destructive")}>
            {message?.text}
          </p>
        </div>
      )}
    </section>
  );
}
