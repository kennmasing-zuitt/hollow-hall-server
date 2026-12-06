// 0005: `events` indexes (EBS-58, ERD v7 "Indexes"): the public list and search, the category and
// city filters, and "one pick of the week" (a unique partial index, so two events can never both
// have `pick: true`).
// Frozen like 0001: the expected state lives in src/core/db/requiredIndexes.ts.

const COLLECTION = 'events';

const indexes = [
    [{ status: 1, visibility: 1, startsAt: 1 }, {}],
    [{ category: 1, startsAt: 1 }, {}],
    [{ 'venue.city': 1, startsAt: 1 }, {}],
    [{ pick: 1 }, { unique: true, partialFilterExpression: { pick: true } }],
];

const nameOf = (key) =>
    Object.entries(key)
        .map(([field, direction]) => `${field}_${direction}`)
        .join('_');

export async function up(db) {
    for (const [key, options] of indexes) {
        await db.collection(COLLECTION).createIndex(key, { ...options, name: nameOf(key) });
    }
}

export async function down(db) {
    for (const [key] of indexes) {
        try {
            await db.collection(COLLECTION).dropIndex(nameOf(key));
        } catch (err) {
            if (err?.codeName !== 'IndexNotFound' && err?.codeName !== 'NamespaceNotFound')
                throw err;
        }
    }
}
