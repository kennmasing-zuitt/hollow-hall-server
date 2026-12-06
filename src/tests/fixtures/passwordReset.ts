import { PasswordResetModel } from '../../mods/auth/db/passwordReset.model.js';
import { hashResetToken, newResetToken } from '../../mods/auth/service/passwordReset/resetToken.js';
import type { ObjectId } from './ids.js';

export interface PlantedReset {
    // The raw token, as the email link would carry it
    token: string;
    tokenHash: string;
}

// Plants a reset link with a known raw token (valid by default: open, 30 minutes left). Pass
// `usedAt` for a used link or a past `expiresAt` for one that expired before the TTL removed it.
// Only the hash is stored, as in production.
export async function insertPasswordReset(
    userId: ObjectId,
    overrides: { token?: string; expiresAt?: Date; usedAt?: Date | null } = {},
): Promise<PlantedReset> {
    const token = overrides.token ?? newResetToken();
    const tokenHash = hashResetToken(token);
    await PasswordResetModel.create({
        userId,
        tokenHash,
        expiresAt: overrides.expiresAt ?? new Date(Date.now() + 30 * 60_000),
        usedAt: overrides.usedAt ?? null,
    });
    return { token, tokenHash };
}
