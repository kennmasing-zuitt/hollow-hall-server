// 0006: `holds` and `bookings` query indexes (EBS-60, ERD v7 "Indexes"): a customer's own holds
// and bookings, one hold per (user, idempotency key), the admin booking list by event and status,
// and the refund work list. Bookings and payments get no TTL index: they are never deleted.
// Frozen like 0001: the expected state lives in src/core/db/requiredIndexes.ts.

const indexes = [
    ['holds', { userId: 1 }, {}],
    // The same user and key find the same hold; holds without a key do not collide
    [
        'holds',
        { userId: 1, idempotencyKey: 1 },
        { unique: true, partialFilterExpression: { idempotencyKey: { $type: 'string' } } },
    ],
    ['bookings', { userId: 1, createdAt: -1 }, {}],
    ['bookings', { 'event.id': 1, status: 1, createdAt: -1 }, {}],
    ['bookings', { 'refund.status': 1, 'refund.updatedAt': -1 }, {}],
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
