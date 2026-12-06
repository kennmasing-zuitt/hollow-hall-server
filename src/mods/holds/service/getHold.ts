import { NotFoundError } from '../../../shared/errors/AppError.js';
import { holdsRepository } from '../db/repository/index.js';
import { withLiveEvent, type HoldResult } from './holdResult.js';

// The signed-in user's own hold. Someone else's hold, or none, is the same 404. It only reads:
// an overdue hold shows as `expired` (see holdStatusAt) and the timer or a release gives its
// tickets back.
export async function getHold(userId: string, holdId: string): Promise<HoldResult> {
    const hold = await holdsRepository.findOwnedById(holdId, userId);
    if (!hold) throw new NotFoundError('Hold not found.');
    return withLiveEvent(hold);
}
