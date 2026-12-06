import { Router } from 'express';
import { authenticate } from '../../../../core/middleware/authenticate.js';
import { validate } from '../../../../core/middleware/validate.js';
import { enquiriesController } from './controllers/index.js';
import { EnquiryInput } from './dto/enquiryInput.dto.js';
import { ENQUIRIES_PATHS } from './paths.js';

// A signed-in buyer asks about an enquiry tier. The CSRF check runs before this router.
export const enquiriesRouter = Router();
enquiriesRouter.use(authenticate);
enquiriesRouter.post(
    ENQUIRIES_PATHS.create,
    validate(EnquiryInput),
    enquiriesController.createEnquiry,
);
