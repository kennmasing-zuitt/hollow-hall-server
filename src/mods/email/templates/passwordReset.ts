import type { PasswordResetData, RenderedEmail } from '../email.types.js';

export function renderPasswordReset(data: PasswordResetData): RenderedEmail {
    return {
        subject: 'Reset your Hollow Hall password',
        text: [
            `Hi ${data.firstName},`,
            '',
            'Use this link to choose a new password:',
            data.resetUrl,
            '',
            `The link works once and expires in ${data.expiresInMinutes} minutes.`,
            'If you did not ask for this, you can ignore this email. Your password stays the same.',
            'When you reset your password, you are signed out everywhere.',
            '',
            'Hollow Hall',
        ].join('\n'),
    };
}
