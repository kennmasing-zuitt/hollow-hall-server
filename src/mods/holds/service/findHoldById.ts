import type { Types } from 'mongoose';
import type { Session } from '../../../core/db/withTransaction.js';
import type { HoldRecord } from '../db/hold.types.js';
import { holdsRepository } from '../db/repository/index.js';

// A hold by id for the payments module (settling a payment acts for the system, not for a user).
export const findHoldById = (
    holdId: Types.ObjectId | string,
    session?: Session,
): Promise<HoldRecord | null> => holdsRepository.findById(holdId, session);

// The signed-in user's own hold, inside a transaction when one is given. null for someone else's.
export const findOwnedHold = (
    holdId: string,
    userId: string,
    session?: Session,
): Promise<HoldRecord | null> => holdsRepository.findOwnedById(holdId, userId, session);
