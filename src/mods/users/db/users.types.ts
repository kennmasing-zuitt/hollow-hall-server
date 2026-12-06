import { InferSchemaType, Types } from 'mongoose';
import { UserModel, UserSchema } from './user.model.js';

// Stored shape (includes createdAt/updatedAt from `timestamps: true`)
export type User = InferSchemaType<typeof UserSchema> & {
    _id: Types.ObjectId;
};

// What queries return: User + _id + methods like comparePassword
export type UserDocument = InstanceType<typeof UserModel>;

// One entry in user.roles
export type UserRole = User['roles'][number];

// Input for the repository; password is already hashed by the service
export type CreateUserData = Pick<User, 'name' | 'email' | 'password'>;

// What res.json(user) sends back (see toJSON in the model)
export type PublicUser = Omit<User, 'password'> & { id: string };
