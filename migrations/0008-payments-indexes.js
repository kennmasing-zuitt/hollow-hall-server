// 0008: `payments` query indexes (EBS-63, ERD v7 "Indexes"): the attempts of one hold (newest
// first), one provider payment per (provider, providerPaymentId), one attempt per (user,
// Idempotency-Key), and the reconcile scan over `processing` attempts by last update.
// `ref_1` and the one-processing-attempt-per-hold index come from 0001. Payments are never deleted:
// no TTL index. Frozen like 0001: the expected state lives in src/core/db/requiredIndexes.ts.

const indexes = [
    ['payments', { holdId: 1, createdAt: -1 }, {}],
    [
        'payments',
        { provider: 1, providerPaymentId: 1 },
        { unique: true, partialFilterExpression: { providerPaymentId: { $type: 'string' } } },
    ],
    [
        'payments',
        { userId: 1, idempotencyKey: 1 },
        { unique: true, partialFilterExpression: { idempotencyKey: { $type: 'string' } } },
    ],
    ['payments', { status: 1, updatedAt: 1 }, {}],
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
