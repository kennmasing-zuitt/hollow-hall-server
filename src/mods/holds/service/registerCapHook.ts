import { setEventTimesSavedHook } from '../../events/service/index.js';
import { capActiveHolds } from './capActiveHolds.js';

// Tells the events module to call capActiveHolds when an admin edit moves the start or a tier's
// sales times (EBS-105). Called once, when the holds module loads; events never imports holds.
export function registerCapHook(): void {
    setEventTimesSavedHook(async (event, session) => {
        await capActiveHolds(event, session);
    });
}
