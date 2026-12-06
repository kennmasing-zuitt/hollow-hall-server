import type { Response } from 'express';
import { authService } from '../../../service/index.js';
import { LookupInput } from '../dto/auth.dto.js';
import { BodyRequest } from '../../../../../shared/types/http.types.js';

export const lookup = async (req: BodyRequest<LookupInput>, res: Response): Promise<void> => {
    const { email } = req.validatedData as LookupInput;

    res.set('Cache-Control', 'no-store');
    res.json(await authService.lookup(email));
};
