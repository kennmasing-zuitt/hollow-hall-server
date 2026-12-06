import type { Response } from 'express';
import { currentUser } from '../../../../../core/auth/identity.js';
import { toPublicUser } from '../../../../auth/rest/v1/dto/user.dto.js';
import { accountService } from '../../../service/index.js';
import { toProfile } from '../dto/profile.dto.js';
import type { UpdateProfileInput } from '../dto/updateProfile.dto.js';
import type { BodyRequest } from '../../../../../shared/types/http.types.js';

// `user` is the public user the header shows (its `name` is recomputed from the new names).
export const updateProfile = async (
    req: BodyRequest<UpdateProfileInput>,
    res: Response,
): Promise<void> => {
    const user = await accountService.updateProfile(
        currentUser(req).id,
        req.validatedData as UpdateProfileInput,
    );
    res.set('Cache-Control', 'no-store');
    res.json({ profile: toProfile(user), user: toPublicUser(user) });
};
