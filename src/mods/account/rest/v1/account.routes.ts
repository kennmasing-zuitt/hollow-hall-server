import { Router } from 'express';
import { authenticate } from '../../../../core/middleware/authenticate.js';
import { validate } from '../../../../core/middleware/validate.js';
import { accountController } from './controllers/index.js';
import { UpdateProfileInput } from './dto/updateProfile.dto.js';
import { photoUpload } from './photoUpload.js';
import { ACCOUNT_PATHS } from './paths.js';

// The CSRF check runs for every write before these routers. `authenticate` runs before the
// multipart parser, so a signed-out request has none of its bytes read.
export const accountRouter = Router();
accountRouter.get(ACCOUNT_PATHS.profile, authenticate, accountController.getProfile);
accountRouter.patch(
    ACCOUNT_PATHS.profile,
    authenticate,
    validate(UpdateProfileInput),
    accountController.updateProfile,
);
accountRouter.post(
    ACCOUNT_PATHS.profilePhoto,
    authenticate,
    photoUpload,
    accountController.uploadPhoto,
);
