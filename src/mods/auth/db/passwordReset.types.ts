import { InferSchemaType, Types } from 'mongoose';
import { PasswordResetSchema } from './passwordReset.model.js';

// Stored shape of a reset link (includes `createdAt` from the schema's timestamps)
export type PasswordReset = InferSchemaType<typeof PasswordResetSchema> & {
    _id: Types.ObjectId;
};

export type CreatePasswordResetData = Pick<
    PasswordReset,
    'userId' | 'tokenHash' | 'createdAt' | 'expiresAt'
>;
