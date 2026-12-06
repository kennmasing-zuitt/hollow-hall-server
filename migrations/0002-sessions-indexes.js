// 0002: indexes of the `sessions` collection (EBS-56). connect-mongo owns the documents
// ({ _id: sid, expires: Date, session: { cookie, userId, csrfToken } }, stringify: false).
// `expires` is deleted by the TTL when it passes; the API ignores an expired session before that.
// `session.userId` makes "end every session of this user" an index lookup.
// Frozen like 0001: the expected state lives in src/core/db/requiredIndexes.ts.

const indexes = [
    ['sessions', { expires: 1 }, { expireAfterSeconds: 0 }],
    ['sessions', { 'session.userId': 1 }, {}],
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
            if (err?.codeName !== 'IndexNotFound' && err?.codeName !== 'NamespaceNotFound') {
                throw err;
            }
        }
    }
}
