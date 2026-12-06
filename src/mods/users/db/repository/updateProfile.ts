import type { Session } from '../../../../core/db/withTransaction.js';
import { UserModel } from '../user.model.js';
import type { UpdateProfileData, User } from '../users.types.js';

// One atomic write. `timestamps: true` puts `updatedAt` in the same update, so it moves on every
// write, also when the values are the same; `createdAt` and the email are never touched. The
// fields are named one by one: nothing from the request goes in as an operator. Returns the user
// after the write, or null when the id matches no user.
export const updateProfile = async (
    id: string,
    data: UpdateProfileData,
    session?: Session,
): Promise<User | null> => {
    const $set: Record<string, string> = { firstName: data.firstName, lastName: data.lastName };
    const $unset: Record<string, 1> = {};
    if (typeof data.mobile === 'string') $set.mobile = data.mobile;
    else if (data.mobile === null) $unset.mobile = 1;
    if (typeof data.city === 'string') $set['address.city'] = data.city;
    else if (data.city === null) $unset['address.city'] = 1;

    const update = Object.keys($unset).length ? { $set, $unset } : { $set };
    return UserModel.findOneAndUpdate({ _id: id }, update, {
        returnDocument: 'after',
        runValidators: true,
        session,
    }).lean<User>();
};
