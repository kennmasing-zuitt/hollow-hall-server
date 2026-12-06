// The allowed status changes of every record that has a lifecycle (statechart rules, ERD v7).
// A repository change is a conditional write `{_id, status: {$in: allowedFrom(kind, to)}}`, so
// two competing writers cannot both move the same record. There is no timer edge into payment
// `succeeded` or booking `confirmed`: only a verified provider answer moves those.

export const TRANSITIONS = {
    hold: {
        active: ['expired', 'released', 'paid'],
        expired: [],
        released: [],
        paid: [],
    },
    booking: {
        pending: ['confirmed', 'failed'],
        confirmed: ['cancelled'],
        failed: [],
        cancelled: [],
    },
    payment: {
        processing: ['succeeded', 'failed'],
        succeeded: [],
        failed: [],
    },
    refund: {
        pending: ['refunded', 'failed'],
        refunded: [],
        // A failed refund can be tried again
        failed: ['pending'],
    },
    confirmationEmail: {
        queued: ['sent', 'failed'],
        sent: [],
        // A failed e-mail can be queued again
        failed: ['queued'],
    },
} as const satisfies Record<string, Record<string, readonly string[]>>;

export type LifecycleKind = keyof typeof TRANSITIONS;

export class IllegalTransitionError extends Error {
    constructor(kind: string, from: string, to: string) {
        super(`${kind}: ${from} -> ${to} is not an allowed status change`);
    }
}

const table = (kind: LifecycleKind): Record<string, readonly string[]> => TRANSITIONS[kind];

export const canTransition = (kind: LifecycleKind, from: string, to: string): boolean =>
    table(kind)[from]?.includes(to) ?? false;

export function assertTransition(kind: LifecycleKind, from: string, to: string): void {
    if (!canTransition(kind, from, to)) throw new IllegalTransitionError(kind, from, to);
}

// Every status that may move to `to`: the `from` side of a conditional write.
export function allowedFrom(kind: LifecycleKind, to: string): string[] {
    const sources = Object.entries(table(kind))
        .filter(([, targets]) => targets.includes(to))
        .map(([from]) => from);
    if (sources.length === 0) throw new IllegalTransitionError(kind, '(any)', to);
    return sources;
}
