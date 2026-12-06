// 0007: `enquiries` query indexes (EBS-68, ERD v7 "Indexes"): the admin inbox by status, newest
// first (the reference breaks a tie), and the enquiries of one event tier. `ref` is unique since
// 0001. Frozen like 0001: the expected state lives in src/core/db/requiredIndexes.ts.

const indexes = [
    ['enquiries', { status: 1, createdAt: -1, ref: -1 }, {}],
    ['enquiries', { eventId: 1, tierId: 1 }, {}],
];

const nameOf = (key) =>
    Object.entries(key)
        .map(([field, direction]) => `${field}_${direction}`)
        .join('_');

export async function up(db) {
    for (const [collection, key, options] of indexes) {
        await db.collection(collection).createIndex(key, { ...options, name: nameOf(key) });
    }
}

export async function down(db) {
    for (const [collection, key] of indexes) {
        try {
            await db.collection(collection).dropIndex(nameOf(key));
        } catch (err) {
            if (err?.codeName !== 'IndexNotFound' && err?.codeName !== 'NamespaceNotFound')
                throw err;
        }
    }
}
