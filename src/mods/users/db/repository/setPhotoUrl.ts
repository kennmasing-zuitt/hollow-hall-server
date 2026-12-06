import type { Session } from '../../../../core/db/withTransaction.js';
import { UserModel } from '../user.model.js';

// One atomic write that returns the photo the user had BEFORE it (null when there was none), so
// the caller removes exactly the file this write replaced. Returns undefined when the id matches
// no user.
export const setPhotoUrl = async (
    id: string,
    photoUrl: string,
    session?: Session,
): Promise<{ previous: string | null } | undefined> => {
    const before = await UserModel.findOneAndUpdate(
        { _id: id },
        { $set: { photoUrl } },
        { returnDocument: 'before', projection: { photoUrl: 1 }, session },
    ).lean<{ photoUrl?: string }>();
    return before ? { previous: before.photoUrl ?? null } : undefined;
};
