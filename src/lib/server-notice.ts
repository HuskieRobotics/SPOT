/**
 * What every page says when the server has no database, or its database does not answer (ST-1,
 * #413), from the health check's answer. The browser's half of `src/components/server-notice.tsx`,
 * apart so the words can be tested without a browser.
 */

/** The parts of `/api/health`'s answer the notice reads. */
export interface HealthAnswer {
  status?: unknown;
  database?: unknown;
}

export interface Notice {
  title: string;
  text: string;
  /** The words of the link to the settings page. */
  link: string;
}

export function noticeFor(health: HealthAnswer | null): Notice | null {
  if (!health || health.status !== "unavailable") return null;
  if (health.database === "not set")
    return {
      title: "SPOT has no database yet",
      text: "MONGODB_URI is not set, so this server can't load or save anything. Whoever runs the server sets it in the server's environment and restarts SPOT.",
      link: "An admin's Settings page says how.",
    };
  return {
    title: "SPOT can't reach its database",
    text: "This server can't load or save anything until it can.",
    link: "An admin's Settings page says why.",
  };
}
