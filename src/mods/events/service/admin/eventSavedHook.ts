import type { Session } from '../../../../core/db/withTransaction.js';
import type { EventRecord } from '../../db/event.types.js';

// Other modules learn that an admin edit moved the start or a tier's sales times (EBS-105): the
// holds module lowers the deadline of the holds that the new times cut short. The hook runs in
// the transaction that saves the event, so the event and the holds change together. It is
// registered once when the holds module loads; events never imports holds. With no hook
// registered nothing else runs.
export type EventTimesSavedHook = (event: EventRecord, session: Session) => Promise<void>;

let hook: EventTimesSavedHook | null = null;

// Pass null to remove the hook (tests)
export function setEventTimesSavedHook(fn: EventTimesSavedHook | null): void {
    hook = fn;
}

export async function runEventTimesSavedHook(event: EventRecord, session: Session): Promise<void> {
    if (hook) await hook(event, session);
}
