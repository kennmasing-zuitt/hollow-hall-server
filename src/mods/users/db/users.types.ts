import { InferSchemaType, Types } from 'mongoose';
import { UserModel, UserSchema } from './user.model.js';

// Stored shape (includes createdAt/updatedAt from `timestamps: true`)
type StoredUser = InferSchemaType<typeof UserSchema> & {
    _id: Types.ObjectId;
};

// A user as the services hand it out: the password hash is private and never part of it.
export type User = Omit<StoredUser, 'passwordHash'>;

// What queries return before it is turned into a User
export type UserDocument = InstanceType<typeof UserModel>;

// Input for the repository; the password is already hashed by the auth service
export type CreateUserData = Pick<StoredUser, 'firstName' | 'lastName' | 'email' | 'passwordHash'>;
