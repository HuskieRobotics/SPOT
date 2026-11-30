/**
 * What the command-line tools that reach a database share (`npm run migrate`,
 * `npm run positions:clear`): the address comes from the terminal's environment, never the
 * command line, and a database that doesn't answer gets one line on what to fix, as the settings
 * page says it, instead of the driver's stack trace.
 */
import { MongoClient } from "mongodb";
import { databaseHint, redact } from "../src/server/status";

export function fail(message: string, code = 2): never {
  console.error(message);
  process.exit(code);
}

/** Where a client points, without its credentials: hosts and database. */
export function place(client: MongoClient): string {
  const { srvHost, hosts, dbName } = client.options;
  const where = srvHost ?? hosts.map((h) => h.toString()).join(",");
  return `${where}/${dbName}`;
}

/** Where an address points, or null if the driver can't read it (`connect` then says so). */
export function placeOf(uri: string): string | null {
  try {
    return place(new MongoClient(uri));
  } catch {
    return null;
  }
}

/** A client connected to `uri`, or a line on what to fix (exit 2). */
export async function connect(
  uri: string,
  name: "V5_MONGODB_URI" | "MONGODB_URI",
): Promise<MongoClient> {
  const whose = name === "MONGODB_URI" ? "v6's" : "v5's";
  let client: MongoClient | undefined;
  try {
    client = new MongoClient(uri);
    return await client.connect();
  } catch (error) {
    const detail = redact(error instanceof Error ? error.message : String(error), {
      MONGODB_URI: uri,
    });
    fail(
      `Could not reach ${whose} database${client ? ` ${place(client)}` : ""} (${name}): ` +
        `${detail}\n${databaseHint(detail).replaceAll("MONGODB_URI", name)}`,
    );
  }
}
