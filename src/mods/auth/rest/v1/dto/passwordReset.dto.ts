import { z } from 'zod';
import { Email, Password } from './auth.dto.js';

export const ForgotPasswordInput = z.object({ email: Email });

// The reset body is read in two steps (see the controller): a token that is not a 43-character
// base64url string is 400, and only then is the new password checked (422).
// What `newResetToken` makes: 32 bytes as base64url, 43 characters
export const RESET_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;
export const ResetToken = z.string().regex(RESET_TOKEN_PATTERN);
export const ResetPasswordInput = z.object({ password: Password });

export type ForgotPasswordInput = z.infer<typeof ForgotPasswordInput>;
export type ResetPasswordInput = z.infer<typeof ResetPasswordInput>;
