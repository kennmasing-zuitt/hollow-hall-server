import { model, Schema } from 'mongoose';

// ERD v7 `passwordResets`. `tokenHash` is the SHA-256 of the raw token, which only the email
// holds. The unique index on it and the TTL index on `expiresAt` come from migration 0001, the
// `userId` index from 0004. `usedAt` null means the link is still open.
export const PasswordResetSchema = new Schema(
    {
        userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
        tokenHash: { type: String, required: true, match: /^[0-9a-f]{64}$/ },
        expiresAt: { type: Date, required: true },
        usedAt: { type: Date, default: null },
    },
    {
        collection: 'passwordResets',
        timestamps: { createdAt: true, updatedAt: false },
        versionKey: false,
    },
);

export const PasswordResetModel = model('PasswordReset', PasswordResetSchema);
