import type { Response } from 'express';
import { authService } from '../../../service/index.js';
import { ForgotPasswordInput } from '../dto/passwordReset.dto.js';
import { BodyRequest } from '../../../../../shared/types/http.types.js';

// The same answer for every valid email, known or not: the work happens after this response.
export const forgotPassword = (req: BodyRequest<ForgotPasswordInput>, res: Response): void => {
    const { email } = req.validatedData as ForgotPasswordInput;
    authService.requestPasswordReset(email);

    res.set('Cache-Control', 'no-store');
    res.json({ message: "We've sent a reset link." });
};
