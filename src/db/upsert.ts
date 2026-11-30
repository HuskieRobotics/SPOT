/**
 * Replacing a document, or inserting it the first time, when several requests may do so at once.
 *
 * MongoDB retries a racing upsert by itself only when its filter names exactly the unique index's
 * fields. SPOT's filters also name `tenantId` (DV-8), so when two requests write a new document at
 * the same moment, both try to insert it and the second fails with E11000, duplicate key. Phones
 * signing in to a new event each save its schedule from TBA, so this happens on an event's first
 * minutes (#417). By then the document exists, so the write is tried again, and replaces it.
 */
import type { Collection, Document, Filter, WithoutId } from "mongodb";

const DUPLICATE_KEY = 11000;

export async function replaceOrInsert<T extends Document>(
  collection: Collection<T>,
  filter: Filter<T>,
  replacement: WithoutId<T>,
): Promise<void> {
  try {
    await collection.replaceOne(filter, replacement, { upsert: true });
  } catch (error) {
    if ((error as { code?: unknown }).code !== DUPLICATE_KEY) throw error;
    await collection.replaceOne(filter, replacement, { upsert: true });
  }
}
