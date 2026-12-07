// The indexes the API needs before it takes traffic (ERD v7, "Indexes"): uniqueness, one
// processing payment per hold, and hold expiry. migrations/0001-required-indexes.js creates them;
// this list says what must exist. Start-up and the tests read it. A later migration that adds or
// changes a required index updates this list in the same change.

export interface RequiredIndex {
    collection: string;
    // The index name, which is the default one made from the key
    name: string;
    key: Record<string, 1 | -1>;
    unique?: boolean;
    partial?: Record<string, unknown>;
    ttlSeconds?: number;
}

const DAY_SECONDS = 24 * 60 * 60;

export const REQUIRED_INDEXES: readonly RequiredIndex[] = [
    { collection: 'users', name: 'email_1', key: { email: 1 }, unique: true },

    // EBS-58, migration 0005: public list and search, filters, and one pick of the week.
    {
        collection: 'events',
        name: 'status_1_visibility_1_startsAt_1',
        key: { status: 1, visibility: 1, startsAt: 1 },
    },
    { collection: 'events', name: 'category_1_startsAt_1', key: { category: 1, startsAt: 1 } },
    {
        collection: 'events',
        name: 'venue.city_1_startsAt_1',
        key: { 'venue.city': 1, startsAt: 1 },
    },
    {
        collection: 'events',
        name: 'pick_1',
        key: { pick: 1 },
        unique: true,
        partial: { pick: true },
    },

    { collection: 'bookings', name: 'ref_1', key: { ref: 1 }, unique: true },
    {
        collection: 'bookings',
        name: 'holdId_1',
        key: { holdId: 1 },
        unique: true,
        partial: { holdId: { $type: 'objectId' } },
    },
    {
        collection: 'bookings',
        name: 'paymentId_1',
        key: { paymentId: 1 },
        unique: true,
        partial: { paymentId: { $type: 'objectId' } },
    },

    { collection: 'payments', name: 'ref_1', key: { ref: 1 }, unique: true },
    {
        collection: 'payments',
        name: 'holdId_1',
        key: { holdId: 1 },
        unique: true,
        partial: { status: 'processing' },
    },

    { collection: 'enquiries', name: 'ref_1', key: { ref: 1 }, unique: true },
    // EBS-68, migration 0007: the admin inbox by status (newest first) and one tier's enquiries.
    {
        collection: 'enquiries',
        name: 'status_1_createdAt_-1_ref_-1',
        key: { status: 1, createdAt: -1, ref: -1 },
    },
    { collection: 'enquiries', name: 'eventId_1_tierId_1', key: { eventId: 1, tierId: 1 } },

    { collection: 'passwordResets', name: 'tokenHash_1', key: { tokenHash: 1 }, unique: true },
    { collection: 'passwordResets', name: 'expiresAt_1', key: { expiresAt: 1 }, ttlSeconds: 0 },
    // EBS-73, migration 0004: "delete the user's other open links" is an index lookup.
    { collection: 'passwordResets', name: 'userId_1', key: { userId: 1 } },

    // Sessions (EBS-56, migration 0002). connect-mongo writes `expires`; the TTL deletes expired
    // sessions, and the API ignores an expired one before the TTL runs.
    { collection: 'sessions', name: 'expires_1', key: { expires: 1 }, ttlSeconds: 0 },
    { collection: 'sessions', name: 'session.userId_1', key: { 'session.userId': 1 } },

    { collection: 'holds', name: 'status_1_expiresAt_1', key: { status: 1, expiresAt: 1 } },
    { collection: 'holds', name: 'eventId_1_status_1', key: { eventId: 1, status: 1 } },
    {
        collection: 'holds',
        name: 'endedAt_1',
        key: { endedAt: 1 },
        ttlSeconds: 30 * DAY_SECONDS,
        partial: { status: { $in: ['expired', 'released'] } },
    },

    // EBS-60, migration 0006: a customer's own holds, one hold per (user, idempotency key), a
    // customer's bookings, the admin list by event and status, and the refund work list.
    // Bookings and payments have no TTL index: they are never deleted.
    { collection: 'holds', name: 'userId_1', key: { userId: 1 } },
    {
        collection: 'holds',
        name: 'userId_1_idempotencyKey_1',
        key: { userId: 1, idempotencyKey: 1 },
        unique: true,
        partial: { idempotencyKey: { $type: 'string' } },
    },
    {
        collection: 'bookings',
        name: 'userId_1_createdAt_-1',
        key: { userId: 1, createdAt: -1 },
    },
    {
        collection: 'bookings',
        name: 'event.id_1_status_1_createdAt_-1',
        key: { 'event.id': 1, status: 1, createdAt: -1 },
    },
    {
        collection: 'bookings',
        name: 'refund.status_1_refund.updatedAt_-1',
        key: { 'refund.status': 1, 'refund.updatedAt': -1 },
    },

    // EBS-63, migration 0008: the attempts of one hold, one provider payment per provider id, one
    // attempt per (user, Idempotency-Key), and the reconcile scan over `processing` attempts.
    { collection: 'payments', name: 'holdId_1_createdAt_-1', key: { holdId: 1, createdAt: -1 } },
    {
        collection: 'payments',
        name: 'provider_1_providerPaymentId_1',
        key: { provider: 1, providerPaymentId: 1 },
        unique: true,
        partial: { providerPaymentId: { $type: 'string' } },
    },
    {
        collection: 'payments',
        name: 'userId_1_idempotencyKey_1',
        key: { userId: 1, idempotencyKey: 1 },
        unique: true,
        partial: { idempotencyKey: { $type: 'string' } },
    },
    { collection: 'payments', name: 'status_1_updatedAt_1', key: { status: 1, updatedAt: 1 } },
];
