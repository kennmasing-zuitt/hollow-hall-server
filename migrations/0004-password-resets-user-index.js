// 0004: `passwordResets.userId` index (EBS-73, ERD v7 "Indexes"). A successful reset deletes the
// user's other open links; this makes that an index lookup. The `tokenHash` unique index and the
// `expiresAt` TTL index come from 0001.
// Frozen like 0001: the expected state lives in src/core/db/requiredIndexes.ts.

const COLLECTION = 'passwordResets';
const NAME = 'userId_1';

export async function up(db) {
    await db.collection(COLLECTION).createIndex({ userId: 1 }, { name: NAME });
}

export async function down(db) {
    try {
        await db.collection(COLLECTION).dropIndex(NAME);
    } catch (err) {
        if (err?.codeName !== 'IndexNotFound' && err?.codeName !== 'NamespaceNotFound') throw err;
    }
}
