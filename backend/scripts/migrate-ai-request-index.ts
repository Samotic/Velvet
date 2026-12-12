/**
 * Creates the index that makes an advisor `requestId` mean one question.
 *
 *   cd backend && npx tsx scripts/migrate-ai-request-index.ts            # dry run
 *   cd backend && npx tsx scripts/migrate-ai-request-index.ts --apply    # writes
 *
 * **Dry run is the default, and `--apply` is required to write anything**,
 * like every migration here.
 *
 * ── What it creates ──
 * `userId_1_requestId_1_role_1` on `aichatmessages` — unique, partial on
 * `requestId` being a string. See `src/models/aiRequestIndex.ts`.
 *
 * ── Why a script ──
 * `autoIndex` is off in production. Without this index the advisor still
 * works, but two requests carrying the same id can both store the question and
 * both pay for an answer: the duplicate protection is the index, not the code.
 *
 * ── When ──
 * After the API that writes `requestId` is live (older code writes none, so
 * nothing can collide), and **before** the frontend that sends ids is exposed.
 * If duplicates have already landed, they are reported and the create fails
 * loudly rather than half-succeeding.
 *
 * It also drops `userId_1_requestId_1`, the non-unique lookup index an earlier
 * build of this change declared, if it exists: the unique index serves the
 * same lookups.
 *
 * Idempotent: an index already matching is left alone. Safe to re-run.
 */
import 'dotenv/config';
import mongoose from 'mongoose';

import { connectDb, disconnectDb } from '../src/lib/db';
import { env } from '../src/config/env';
import {
  AI_REQUEST_INDEX_FILTER,
  AI_REQUEST_INDEX_KEYS,
  AI_REQUEST_INDEX_NAME,
} from '../src/models/aiRequestIndex';

const DRY = !process.argv.includes('--apply');
const OLD_LOOKUP = 'userId_1_requestId_1';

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

  const exists = (await db.listCollections({ name: 'aichatmessages' }).toArray()).length > 0;
  if (!exists) {
    console.log('collection "aichatmessages" not present yet — the index will be built with it.');
  }
  const col = db.collection('aichatmessages');
  const indexes: IndexInfo[] = exists ? ((await col.indexes()) as IndexInfo[]) : [];
  console.log(`indexes now: ${indexes.map((i) => i.name).join(', ') || 'none'}`);

  const current = indexes.find((i) => i.name === AI_REQUEST_INDEX_NAME);
  const done =
    !!current &&
    current.unique === true &&
    same(current.key, AI_REQUEST_INDEX_KEYS) &&
    same(current.partialFilterExpression, AI_REQUEST_INDEX_FILTER);

  // Anything that would block a unique build.
  const dupes = exists
    ? await col
        .aggregate([
          { $match: { requestId: { $type: 'string' } } },
          { $group: { _id: { u: '$userId', r: '$requestId', role: '$role' }, n: { $sum: 1 } } },
          { $match: { n: { $gt: 1 } } },
          { $count: 'groups' },
        ])
        .toArray()
    : [];
  const withId = exists ? await col.countDocuments({ requestId: { $type: 'string' } }) : 0;
  console.log(`turns with a requestId: ${withId}; duplicate groups: ${dupes[0]?.groups ?? 0}`);

  if (done) {
    console.log(`✓ ${AI_REQUEST_INDEX_NAME} already present and correct`);
  } else if (current) {
    throw new Error(`${AI_REQUEST_INDEX_NAME} exists with a different definition — inspect it before replacing`);
  } else if ((dupes[0]?.groups ?? 0) > 0) {
    throw new Error('duplicates already stored — resolve them before building the unique index');
  } else if (DRY) {
    console.log(`would create ${AI_REQUEST_INDEX_NAME} (unique, partial)`);
  } else {
    await col.createIndex(
      { ...AI_REQUEST_INDEX_KEYS },
      { name: AI_REQUEST_INDEX_NAME, unique: true, partialFilterExpression: { ...AI_REQUEST_INDEX_FILTER } },
    );
    console.log(`✓ created ${AI_REQUEST_INDEX_NAME}`);
  }

  if (indexes.some((i) => i.name === OLD_LOOKUP)) {
    if (DRY) console.log(`would drop ${OLD_LOOKUP} (replaced by the unique index)`);
    else {
      await col.dropIndex(OLD_LOOKUP);
      console.log(`✓ dropped ${OLD_LOOKUP}`);
    }
  }

  // Verify against what the server now holds, not what was asked for.
  if (!DRY) {
    const after = ((await col.indexes()) as IndexInfo[]).find((i) => i.name === AI_REQUEST_INDEX_NAME);
    const ok =
      !!after &&
      after.unique === true &&
      same(after.key, AI_REQUEST_INDEX_KEYS) &&
      same(after.partialFilterExpression, AI_REQUEST_INDEX_FILTER);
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
