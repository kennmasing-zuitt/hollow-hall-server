import { Router } from 'express';
import { authenticate } from '../../../../core/middleware/authenticate.js';
import { createEnquiryLimiter } from '../../../../core/middleware/rateLimit.js';
import { validate } from '../../../../core/middleware/validate.js';
import { enquiriesController } from './controllers/index.js';
import { EnquiryInput } from './dto/enquiryInput.dto.js';
import { ENQUIRIES_PATHS } from './paths.js';

// A signed-in buyer asks about an enquiry tier. The CSRF check runs before this router. The limit
// option is for tests; the app uses ENQUIRY_RATE_LIMIT_MAX (5 per account per hour, EBS-105). The
// limiter runs after `authenticate` (it keys on the account) and before `validate`, so a bad
// body counts too.
export function createEnquiriesRouter(options: { enquiryLimit?: number } = {}): Router {
    const router = Router();
    router.use(authenticate);
    router.post(
        ENQUIRIES_PATHS.create,
        createEnquiryLimiter(options.enquiryLimit),
        validate(EnquiryInput),
        enquiriesController.createEnquiry,
    );
    return router;
}

export const enquiriesRouter = createEnquiriesRouter();
