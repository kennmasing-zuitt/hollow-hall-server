import type { Request, Response } from 'express';
import { currentUser } from '../../../../../core/auth/identity.js';
import { usersService } from '../../../../users/service/index.js';
import { NotFoundError } from '../../../../../shared/errors/AppError.js';
import { toMeUser } from '../dto/me.dto.js';

export const me = async (req: Request, res: Response): Promise<void> => {
    const user = await usersService.findById(currentUser(req).id);
    if (!user) throw new NotFoundError(); // deleted between authenticate and here
    res.set('Cache-Control', 'no-store');
    res.json({ user: toMeUser(user) });
};
