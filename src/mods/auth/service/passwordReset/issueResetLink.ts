import { env } from '../../../../core/config/env.js';
import { sendEmail } from '../../../email/index.js';
import { usersService } from '../../../users/service/index.js';
import { authRepository } from '../../db/repository/index.js';
import { RESET_LINK_MINUTES, hashResetToken, newResetToken } from './resetToken.js';

// `${CLIENT_URL}/reset-password#token=<raw>`: the token is in the fragment, so it never reaches
// a server log or a Referer header, and the client sends it back in the POST body.
const resetUrl = (token: string): string =>
    `${env.CLIENT_URL.replace(/\/+$/, '')}/reset-password#token=${token}`;

// Runs after the route has answered. An unknown email ends here with no document and no mail.
// The raw token exists only in this function and in the email. The mail goes out after the
// document is saved, and never inside a transaction.
export async function issueResetLink(email: string): Promise<void> {
    const user = await usersService.findByEmail(email);
    if (!user) return;

    const token = newResetToken();
    // One clock reading for both fields, so expiresAt is exactly createdAt + 30 minutes.
    const createdAt = new Date();
    await authRepository.createPasswordReset({
        userId: user._id,
        tokenHash: hashResetToken(token),
        createdAt,
        expiresAt: new Date(createdAt.getTime() + RESET_LINK_MINUTES * 60_000),
    });
    // sendEmail logs a failure in safe form and never throws. The user can ask again.
    await sendEmail({
        template: 'passwordReset',
        to: user.email,
        data: {
            firstName: user.firstName,
            resetUrl: resetUrl(token),
            expiresInMinutes: RESET_LINK_MINUTES,
        },
    });
}
