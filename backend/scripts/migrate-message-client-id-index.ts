/**
 * Creates the index that makes a message `clientId` mean one send.
 *
 *   cd backend && npx tsx scripts/migrate-message-client-id-index.ts            # dry run
 *   cd backend && npx tsx scripts/migrate-message-client-id-index.ts --apply    # writes
 *
 * **Dry run is the default, and `--apply` is required to write anything**,
 * like every migration here.
 *
 * ── What it creates ──
 * `senderId_1_clientId_1` on `messages` — unique, partial on `clientId` being a
 * string. See `src/models/messageClientIdIndex.ts`.
 *
 * ── Why a script ──
 * `autoIndex` is off in production. Without this index a retried send is still
 * deduplicated by the lookup in `send`, but two copies racing each other can
 * both miss it and both be stored: the race guard is the index.
 *
 * ── When ──
 * After the API that writes `clientId` is live (older code writes none, so
 * nothing can collide), and before the frontend that sends ids is exposed.
 *
 * Idempotent: an index already matching is left alone. Safe to re-run.
 */
import 'dotenv/config';
import mongoose from 'mongoose';

import { connectDb, disconnectDb } from '../src/lib/db';
import { env } from '../src/config/env';
import {
  MESSAGE_CLIENT_ID_INDEX_FILTER,
  MESSAGE_CLIENT_ID_INDEX_KEYS,
  MESSAGE_CLIENT_ID_INDEX_NAME,
} from '../src/models/messageClientIdIndex';

const DRY = !process.argv.includes('--apply');

type IndexInfo = {
  name?: string;
  key?: Record<string, number>;
  unique?: boolean;
  partialFilterExpression?: Record<string, unknown>;
};

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

async function main(): Promise<void> {
  if (!env.mongoUri) throw new Error('MONGODB_URI is not set');
  await connectDb(env.mongoUri);
  const db = mongoose.connection.db!;
  console.log(`database: ${db.databaseName}${DRY ? '  (dry run — no writes)' : ''}`);

  const exists = (await db.listCollections({ name: 'messages' }).toArray()).length > 0;
  if (!exists) {
    console.log('collection "messages" not present yet — the index will be built with it.');
  }
  const col = db.collection('messages');
  const indexes: IndexInfo[] = exists ? ((await col.indexes()) as IndexInfo[]) : [];
  console.log(`indexes now: ${indexes.map((i) => i.name).join(', ') || 'none'}`);

  const current = indexes.find((i) => i.name === MESSAGE_CLIENT_ID_INDEX_NAME);
  const done =
    !!current &&
    current.unique === true &&
    same(current.key, MESSAGE_CLIENT_ID_INDEX_KEYS) &&
    same(current.partialFilterExpression, MESSAGE_CLIENT_ID_INDEX_FILTER);

  // Anything that would block a unique build.
  const dupes = exists
    ? await col
        .aggregate([
          { $match: { clientId: { $type: 'string' } } },
          { $group: { _id: { s: '$senderId', c: '$clientId' }, n: { $sum: 1 } } },
          { $match: { n: { $gt: 1 } } },
          { $count: 'groups' },
        ])
        .toArray()
    : [];
  const withId = exists ? await col.countDocuments({ clientId: { $type: 'string' } }) : 0;
  console.log(`messages with a clientId: ${withId}; duplicate groups: ${dupes[0]?.groups ?? 0}`);

  if (done) {
    console.log(`✓ ${MESSAGE_CLIENT_ID_INDEX_NAME} already present and correct`);
  } else if (current) {
    throw new Error(`${MESSAGE_CLIENT_ID_INDEX_NAME} exists with a different definition — inspect it before replacing`);
  } else if ((dupes[0]?.groups ?? 0) > 0) {
    throw new Error('duplicates already stored — resolve them before building the unique index');
  } else if (DRY) {
    console.log(`would create ${MESSAGE_CLIENT_ID_INDEX_NAME} (unique, partial)`);
  } else {
    await col.createIndex(
      { ...MESSAGE_CLIENT_ID_INDEX_KEYS },
      { name: MESSAGE_CLIENT_ID_INDEX_NAME, unique: true, partialFilterExpression: { ...MESSAGE_CLIENT_ID_INDEX_FILTER } },
    );
    console.log(`✓ created ${MESSAGE_CLIENT_ID_INDEX_NAME}`);
  }

  // Verify against what the server now holds, not what was asked for.
  if (!DRY) {
    const after = ((await col.indexes()) as IndexInfo[]).find((i) => i.name === MESSAGE_CLIENT_ID_INDEX_NAME);
    const ok =
      !!after &&
      after.unique === true &&
      same(after.key, MESSAGE_CLIENT_ID_INDEX_KEYS) &&
      same(after.partialFilterExpression, MESSAGE_CLIENT_ID_INDEX_FILTER);
    console.log(ok ? '✓ verified: unique, partial, keys match' : '✗ verification failed');
    if (!ok) process.exitCode = 1;
  }
}

main()
  .catch((err) => {
    console.error('migration failed:', err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => disconnectDb());
