import { model, Schema } from 'mongoose';
import { PH_MOBILE_STORED } from './mobile.js';
import { USER_ROLES } from './users.enum.js';

// ERD v7 `users`. `name` is computed from firstName and lastName, never stored.
export const UserSchema = new Schema(
    {
        firstName: { type: String, required: true, trim: true, minlength: 1, maxlength: 50 },
        lastName: { type: String, required: true, trim: true, minlength: 1, maxlength: 50 },
        email: {
            type: String,
            required: true,
            unique: true,
            immutable: true, // an email never changes after sign-up
            lowercase: true,
            trim: true,
            maxlength: 254,
        },
        passwordHash: { type: String, required: true, select: false },
        mobile: { type: String, match: PH_MOBILE_STORED },
        address: {
            city: { type: String, trim: true, maxlength: 60 },
        },
        role: { type: String, required: true, enum: USER_ROLES, default: 'customer' },
        photoUrl: { type: String }, // the storage key of the profile photo (EBS-57), never a URL or path
    },
    {
        collection: 'users',
        timestamps: true,
        versionKey: false, // the ERD has no __v on users
        toJSON: {
            virtuals: true, // adds `id`
            versionKey: false, // drops `__v`
            transform: (_doc, ret: Record<string, unknown>) => {
                const { passwordHash: _passwordHash, ...rest } = ret; // never leaks in responses
                return rest;
            },
        },
    },
);

export const UserModel = model('User', UserSchema);
