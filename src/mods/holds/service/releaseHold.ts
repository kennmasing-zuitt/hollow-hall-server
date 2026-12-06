import { withTransaction } from '../../../core/db/withTransaction.js';
import { NotFoundError } from '../../../shared/errors/AppError.js';
import { holdsRepository } from '../db/repository/index.js';
import { endHold } from './endHold.js';

// DELETE: gives the tickets back. An active hold ends as `released`; one past its deadline ends as
// `expired` (the request-time expiry, so the stock comes back even before the timer runs). Both go
// through endHold's conditional write, so the stock returns once however many requests race. A hold
// that has already ended, or was paid, is left as it is (no error, no stock change): deleting twice
// is safe. Someone else's hold, or none, is 404.
export async function releaseHold(
    userId: string,
    holdId: string,
    now: Date = new Date(),
): Promise<void> {
    await withTransaction(async (session) => {
        const hold = await holdsRepository.findOwnedById(holdId, userId, session);
        if (!hold) throw new NotFoundError('Hold not found.');
        if (hold.status !== 'active') return;
        const reason = hold.expiresAt.getTime() <= now.getTime() ? 'expired' : 'released';
        await endHold(hold._id, reason, session, now);
    });
}
