import { logger } from '../../../core/logger.js';
import { enquiriesRepository } from '../db/repository/index.js';

// Start-up step. A reply still `queued` when the API starts is one whose send was cut off (a crash
// between the SMTP answer and the final write). The e-mail may or may not have gone out, so it is
// recorded as `failed` and never sent again by itself: an administrator decides to retry.
export const recoverQueuedReplies = async (): Promise<number> => {
    const count = await enquiriesRepository.recoverQueued();
    if (count > 0)
        logger.warn('Queued enquiry replies marked failed at start-up', { enquiries: count });
    return count;
};
