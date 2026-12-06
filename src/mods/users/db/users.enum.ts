import 'reflect-metadata';

export enum RoleKey {
    appAdmin = 'appAdmin',
    user = 'user',
}
export const ROLE_KEY_VALUES = Object.values(RoleKey) as RoleKey[];
