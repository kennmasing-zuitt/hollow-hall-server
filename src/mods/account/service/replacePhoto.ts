import { logger } from '../../../core/logger.js';
import { safeError } from '../../../core/logging/safeError.js';
import { NotFoundError, ValidationError } from '../../../shared/errors/AppError.js';
import { usersService } from '../../users/service/index.js';
import { getPhotoStorage } from '../storage/index.js';
import { detectImageType } from './photo/detectImageType.js';

export const PHOTO_TYPE_MESSAGE = 'Use a JPG or PNG photo.';

// Removing a file is cleanup: when it fails the photo is already saved, so it is logged (no
// personal data) and the request carries on.
async function removeQuietly(key: string): Promise<void> {
    try {
        await getPhotoStorage().remove(key);
    } catch (err) {
        logger.warn('Photo cleanup failed', { error: safeError(err) });
    }
}

// Safe replacement: save the new file, switch `photoUrl` with one atomic write that returns the
// old key, then remove the old file. A failure before the switch removes the new file, so the
// user keeps the old photo. Competing uploads each remove only the file their own write replaced,
// so one file is left.
export const replacePhoto = async (userId: string, bytes: Buffer): Promise<void> => {
    const extension = detectImageType(bytes);
    if (!extension) throw new ValidationError({ photo: PHOTO_TYPE_MESSAGE }, PHOTO_TYPE_MESSAGE);

    const key = await getPhotoStorage().save(bytes, extension);
    let replaced: Awaited<ReturnType<typeof usersService.setPhotoUrl>>;
    try {
        replaced = await usersService.setPhotoUrl(userId, key);
    } catch (err) {
        await removeQuietly(key);
        throw err;
    }
    if (!replaced) {
        await removeQuietly(key);
        throw new NotFoundError(); // deleted after authenticate
    }
    if (replaced.previous) await removeQuietly(replaced.previous);
};
