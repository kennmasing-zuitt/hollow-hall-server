import type { Session } from '../../../../core/db/withTransaction.js';
import { PasswordResetModel } from '../passwordReset.model.js';
import { CreatePasswordResetData, PasswordReset } from '../passwordReset.types.js';

export const createPasswordReset = async (
    data: CreatePasswordResetData,
    session?: Session,
): Promise<PasswordReset> => {
    const [doc] = await PasswordResetModel.create([data], { session });
    return doc!.toObject();
};
