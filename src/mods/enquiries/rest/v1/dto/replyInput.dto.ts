import { z } from 'zod';
import { fieldErrors } from '../../../../../core/middleware/validate.js';
import { ValidationError } from '../../../../../shared/errors/AppError.js';
import { REPLY_MAX } from '../../../db/enquiry.model.js';

// The texts are the client's (src/utils/adminEnquiries.js `validateReply`). Only `message` is read:
// any other key (a `toEmail`, a `to`) is dropped, as the recipient is the e-mail saved on the
// enquiry. The text is trimmed before the length is counted.
export const ReplyInput = z.object({
    message: z
        .string('Write a reply before you send it.')
        .trim()
        .min(1, 'Write a reply before you send it.')
        .max(REPLY_MAX, `Use ${REPLY_MAX} characters or fewer.`),
});

export type ReplyInputBody = z.infer<typeof ReplyInput>;

// The client's 422 shape for a reply: `message` is the text of the problem itself (not the general
// "Check the highlighted fields."), and `errors.message` repeats it, as the mock does.
export function parseReplyInput(body: unknown): ReplyInputBody {
    const result = ReplyInput.safeParse(body);
    if (result.success) return result.data;
    const errors = fieldErrors(result.error);
    throw new ValidationError(
        errors,
        errors.message ?? errors._ ?? 'Write a reply before you send it.',
    );
}
