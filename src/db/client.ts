/**
 * The application's one MongoDB connection (docs/spec/21 §6).
 *
 * One client per process, kept on `globalThis` so `next dev`, which reloads modules on every
 * edit, reuses it instead of opening a new pool each time (docs/spec/15 Part 2). The URI comes
 * from the environment only (ADR 0003); it names the database (`.env.example`).
 *
 * Code that reads or writes takes a `Db` argument, so tests pass the in-memory database and
 * only route handlers call `getDb()`.
 */
import { MongoClient, type Db } from "mongodb";
import { DatabaseUnavailable } from "@/lib/refusal";
import { ensureCollections } from "./collections";

interface Connection {
  client: MongoClient;
  db: Promise<Db>;
}

const store = globalThis as typeof globalThis & { __spotMongo?: Connection };

/**
 * The database, connected. With no `MONGODB_URI`, or one the driver cannot use or reach, it throws
 * (or rejects with) `DatabaseUnavailable`, which a route answers with 503 and plain words (ST-1).
 */
export function getDb(): Promise<Db> {
  if (!store.__spotMongo) {
    const uri = process.env.MONGODB_URI;
    if (!uri)
      throw new DatabaseUnavailable(
        "not-set",
        "MONGODB_URI is not set. Copy .env.example to .env.local and fill in the database's address.",
      );
    let client: MongoClient;
    try {
      client = new MongoClient(uri); // reads the string at once: a malformed one throws here
    } catch (error) {
      throw new DatabaseUnavailable("unreachable", messageOf(error));
    }
    const db = client
      .connect()
      .then(async (connected) => {
        const db = connected.db();
        await ensureCollections(db); // fails when the user may not create collections
        return db;
      })
      .catch((error: unknown) => {
        throw new DatabaseUnavailable("unreachable", messageOf(error));
      });
    // A failed first connection is not cached, so the next request tries again.
    db.catch(() => {
      if (store.__spotMongo?.client === client) delete store.__spotMongo;
      void client.close().catch(() => undefined);
    });
    store.__spotMongo = { client, db };
  }
  return store.__spotMongo.db;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
