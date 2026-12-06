import type { Request, Response } from 'express';
import { currentUser } from '../../../../../core/auth/identity.js';
import { ValidationError } from '../../../../../shared/errors/AppError.js';
import { accountService } from '../../../service/index.js';

const NO_PHOTO_MESSAGE = 'Choose a photo to upload.';

// The multipart parser already limited the size, the part count and the field name.
export const uploadPhoto = async (req: Request, res: Response): Promise<void> => {
    if (!req.file) throw new ValidationError({ photo: NO_PHOTO_MESSAGE }, NO_PHOTO_MESSAGE);
    await accountService.replacePhoto(currentUser(req).id, req.file.buffer);
    res.set('Cache-Control', 'no-store');
    res.json({ ok: true });
};
