/**
 * A request refused for a reason a person can act on: an HTTP status, a short code for scripts,
 * and a message in plain words. Route handlers throw it and answer with `refusalResponse`.
 */
export class Refusal extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }

  response(): Response {
    return Response.json({ error: this.code, message: this.message }, { status: this.status });
  }
}

/** What every page says when the server has no database (ST-1). */
export const DATABASE_NOT_SET =
  "This server has no database yet: MONGODB_URI is not set. Whoever runs the server sets it and restarts SPOT; an admin's Settings page says how.";

/** What every page says when the database does not answer (ST-1). */
export const DATABASE_UNREACHABLE =
  "This server can't reach its database right now. An admin's Settings page says why.";

/**
 * The database is missing or does not answer (ST-1): 503 with what to do, never a server error.
 * `detail` is the cause (the driver's error), for the settings page and the log; the response
 * leaves it out.
 */
export class DatabaseUnavailable extends Refusal {
  constructor(
    readonly reason: "not-set" | "unreachable",
    readonly detail: string,
  ) {
    super(
      503,
      reason === "not-set" ? "database-not-set" : "database-unreachable",
      reason === "not-set" ? DATABASE_NOT_SET : DATABASE_UNREACHABLE,
    );
  }
}

/**
 * The driver's errors for a database that stopped answering after SPOT connected to it. By name,
 * so this module needs no driver and the browser may import it.
 */
const LOST_DATABASE = new Set([
  "MongoServerSelectionError",
  "MongoNetworkError",
  "MongoNetworkTimeoutError",
  "MongoTopologyClosedError",
]);

/** Turn a thrown refusal into its response; anything else is a server error. */
export function refusalResponse(error: unknown): Response {
  if (error instanceof Refusal) {
    if (error instanceof DatabaseUnavailable && error.reason === "unreachable")
      console.error(`SPOT can't reach its database: ${error.detail}`);
    return error.response();
  }
  console.error(error);
  if (error instanceof Error && LOST_DATABASE.has(error.name))
    return new DatabaseUnavailable("unreachable", error.message).response();
  return Response.json(
    { error: "server", message: "Something went wrong on the server. Try again." },
    { status: 500 },
  );
}
