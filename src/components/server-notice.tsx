"use client";

/**
 * ST-1 (#413): every page says when the server has no database, or cannot reach it, and how to put
 * it right, instead of failing with an error. It asks the health check once as the page opens, and
 * again every little while until the database answers. With no connection it says nothing: pages
 * that work offline say so themselves.
 */
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { noticeFor, type HealthAnswer, type Notice } from "@/lib/server-notice";

/** How often to ask again while the database does not answer. */
const RECHECK_MS = 15_000;

export const SETTINGS_PAGE = "/admin/settings";

export function ServerNotice() {
  const [notice, setNotice] = useState<Notice | null>(null);
  const pathname = usePathname();

  useEffect(() => {
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const check = async () => {
      let next: Notice | null = null;
      try {
        const response = await fetch("/api/health", { cache: "no-store" });
        next = noticeFor((await response.json().catch(() => null)) as HealthAnswer | null);
      } catch {
        next = null; // no connection
      }
      if (!live) return;
      setNotice(next);
      if (next) timer = setTimeout(() => void check(), RECHECK_MS);
    };
    void check();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, []);

  if (!notice) return null;
  return (
    <div
      role="alert"
      data-testid="server-notice"
      className="bg-muted border-b border-l-4 border-l-amber-500 px-4 py-3 text-sm"
    >
      <p className="font-semibold">{notice.title}</p>
      <p>
        {notice.text}{" "}
        {pathname !== SETTINGS_PAGE && (
          <Link href={SETTINGS_PAGE} className="text-primary underline underline-offset-4">
            {notice.link}
          </Link>
        )}
      </p>
    </div>
  );
}
