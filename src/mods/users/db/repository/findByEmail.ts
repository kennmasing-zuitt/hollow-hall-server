import { UserDocument } from '../../db/users.types.js';
import { UserModel } from '../../db/user.model.js';

export const findByEmail = async (email: string): Promise<UserDocument | null> => {
    const doc = await UserModel.findOne({
        email: email.toLowerCase(),
    });
    return doc ? doc : null;
};
