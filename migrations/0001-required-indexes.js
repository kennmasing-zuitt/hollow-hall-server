// 0001: the indexes that guard uniqueness, money and stock (ERD v7, "Indexes").
// Other ERD query indexes ship with the tickets that add those queries.
// This list is frozen on purpose: a migration never changes after it has run. The expected
// state lives in src/core/db/requiredIndexes.ts, and a test keeps both lists equal.
// TODO(EBS-55): the User model still writes to the collection `User`, not `users`.

const DAY = 24 * 60 * 60;

const indexes = [
    ['users', { email: 1 }, { unique: true }],

    ['bookings', { ref: 1 }, { unique: true }],
    [
        'bookings',
        { holdId: 1 },
        { unique: true, partialFilterExpression: { holdId: { $type: 'objectId' } } },
    ],
    [
        'bookings',
        { paymentId: 1 },
        { unique: true, partialFilterExpression: { paymentId: { $type: 'objectId' } } },
    ],

    ['payments', { ref: 1 }, { unique: true }],
    // One attempt in progress per hold
    [
        'payments',
        { holdId: 1 },
        { unique: true, partialFilterExpression: { status: 'processing' } },
    ],

    ['enquiries', { ref: 1 }, { unique: true }],

    ['passwordResets', { tokenHash: 1 }, { unique: true }],
    ['passwordResets', { expiresAt: 1 }, { expireAfterSeconds: 0 }],

    ['holds', { status: 1, expiresAt: 1 }, {}],
    ['holds', { eventId: 1, status: 1 }, {}],
    // Ended holds are deleted 30 days later. The TTL never returns stock.
    [
        'holds',
        { endedAt: 1 },
        {
            expireAfterSeconds: 30 * DAY,
            partialFilterExpression: { status: { $in: ['expired', 'released'] } },
        },
    ],
];

const nameOf = (key) =>
    Object.entries(key)
        .map(([field, direction]) => `${field}_${direction}`)
        .join('_');

export async function up(db) {
    for (const [collection, key, options] of indexes) {
        // createIndex creates the collection when it does not exist yet
        await db.collection(collection).createIndex(key, { ...options, name: nameOf(key) });
    }
}

export async function down(db) {
    for (const [collection, key] of indexes) {
        try {
            await db.collection(collection).dropIndex(nameOf(key));
        } catch (err) {
            // Already gone (or the collection is): the goal state is reached
            if (err?.codeName !== 'IndexNotFound' && err?.codeName !== 'NamespaceNotFound') {
                throw err;
            }
        }
    }
}
