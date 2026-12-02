/**
 * The settings page (#413; ST-1, ST-8, R-32, TR-10, SEC-4): what the server has and what answers
 * it. It replaces v5's setup wizard: secrets are set in the server's environment, never here, and
 * the event's settings are on the admin page. `src/proxy.ts` lets only a signed-in admin reach it,
 * or on a demo anyone, to look (#374). An admin downloads a backup here (`backup-download.tsx`,
 * #449), and a demo has its reset here (`demo-reset.tsx`).
 */
import type { Metadata } from "next";
import Link from "next/link";
import { BackupDownload } from "./backup-download";
import { DemoReset } from "./demo-reset";
import { ServerSettings } from "./server-settings";

export const metadata: Metadata = {
  title: "Settings · SPOT admin",
};

export default function SettingsPage() {
  return (
    <main className="min-h-safe mx-auto flex max-w-4xl flex-col gap-4 p-4 sm:p-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-3xl font-bold tracking-tight">Settings</h1>
        <nav className="flex items-center gap-4">
          <Link href="/admin" className="text-primary underline-offset-4 hover:underline">
            Admin
          </Link>
          <Link href="/analysis" className="text-primary underline-offset-4 hover:underline">
            Analysis
          </Link>
        </nav>
      </header>
      <ServerSettings />
      <BackupDownload />
      <DemoReset />
    </main>
  );
}
