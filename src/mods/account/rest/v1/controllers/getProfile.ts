import type { Request, Response } from 'express';
import { currentUser } from '../../../../../core/auth/identity.js';
import { accountService } from '../../../service/index.js';
import { toProfile } from '../dto/profile.dto.js';

export const getProfile = async (req: Request, res: Response): Promise<void> => {
    const user = await accountService.getProfile(currentUser(req).id);
    res.set('Cache-Control', 'no-store');
    res.json({ profile: toProfile(user) });
};
