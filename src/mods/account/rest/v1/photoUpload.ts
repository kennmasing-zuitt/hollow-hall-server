import type { NextFunction, Request, Response } from 'express';
import multer, { MulterError } from 'multer';
import { BadRequestError, ValidationError } from '../../../../shared/errors/AppError.js';

export const PHOTO_FIELD = 'photo';
export const PHOTO_MAX_BYTES = 5 * 1024 * 1024; // the ERD's 5 MB
export const PHOTO_TOO_BIG_MESSAGE = 'That photo is over 5 MB.';
const ONE_PHOTO_MESSAGE = `Send one photo in the "${PHOTO_FIELD}" field.`;

// Memory storage: at most 5 MiB per request, handed to the storage adapter after the checks.
// One file, no text fields, two parts at most, and only the `photo` field.
const parser = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: PHOTO_MAX_BYTES, files: 1, fields: 0, parts: 2 },
}).single(PHOTO_FIELD);

// Multer's own messages and the file name never reach the client: each failure becomes one of
// our errors (422 for a wrong request the user can fix, 400 for a broken one).
function toAppError(err: unknown): Error {
    if (err instanceof MulterError) {
        if (err.code === 'LIMIT_FILE_SIZE') {
            return new ValidationError({ photo: PHOTO_TOO_BIG_MESSAGE }, PHOTO_TOO_BIG_MESSAGE);
        }
        return new ValidationError({ photo: ONE_PHOTO_MESSAGE }, ONE_PHOTO_MESSAGE);
    }
    return new BadRequestError(); // a broken or cut-off multipart body
}

export function photoUpload(req: Request, res: Response, next: NextFunction): void {
    parser(req, res, (err: unknown) => next(err ? toAppError(err) : undefined));
}
