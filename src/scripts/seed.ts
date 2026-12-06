import mongoose from 'mongoose';
import { env } from '../core/config/env.js';
import { logger } from '../core/logger.js';
import { safeError } from '../core/logging/safeError.js';
import { usersService } from '../mods/users/service/index.js';
import { authService } from '../mods/auth/service/index.js';
import { connectDB, disconnectDB } from '../core/loaders/connectToMongo.js';
import { RoleKey } from '../mods/users/db/users.enum.js';
import { ConflictError } from '../shared/errors/AppError.js';
import { localOnlyRefusal, resetDomainData, resetRefusal, seedRefusal } from './seedGuards.js';

interface SeedUser {
    name: string;
    email: string;
    password: string;
    roles: RoleKey[];
}

const seedUsers: SeedUser[] = [
    {
        name: 'Admin User',
        email: 'admin@example.com',
        password: 'Admin123!',
        roles: [RoleKey.appAdmin, RoleKey.user],
    },
    {
        name: 'Regular User',
        email: 'user@example.com',
        password: 'User123!',
        roles: [RoleKey.user],
    },
];

// ---------- Guards ----------
const shouldReset = process.argv.includes('--reset');

// Demo data only: never production, and only on a local database (seed and --reset alike)
const refusal =
    seedRefusal({ isProduction: env.isProduction }) ??
    (shouldReset ? resetRefusal(env.MONGO_URI) : null) ??
    localOnlyRefusal(env.MONGO_URI);
if (refusal) {
    logger.error(refusal);
    process.exit(1);
}

// ---------- Steps ----------
async function resetDatabase() {
    const db = mongoose.connection.db;
    if (!db) throw new Error('Not connected');
    // Delete documents, keep the collections' indexes and the migration changelog
    const cleared = await resetDomainData(db);
    logger.warn(`--reset: emptied ${cleared.length} collections in "${mongoose.connection.name}"`);
}

async function seedUser(u: SeedUser): Promise<'created' | 'skipped'> {
    // Idempotent: never create the same email twice
    const existing = await usersService.findByEmail(u.email);
    if (existing) return 'skipped';

    // Same path as a real sign-up, so hashing, defaults and rules all apply\
    try {
        const user = await authService.register(u.name, u.email, u.password);
        // register() gives every new user the default role; apply extra roles here
        await usersService.setRoles(user.id, u.roles);
        return 'created';
    } catch (error) {
        if (error instanceof ConflictError) return 'skipped';
        throw error;
    }
}

async function main() {
    await connectDB();

    if (shouldReset) await resetDatabase();

    let created = 0;
    let skipped = 0;

    for (const u of seedUsers) {
        const outcome = await seedUser(u);
        if (outcome === 'created') {
            created++;
            logger.info('Seeded user', { roles: u.roles });
        } else {
            skipped++;
            logger.info('Skipped user (already exists)', { roles: u.roles });
        }
    }

    logger.info('Seeding complete', { created, skipped });
}

// ---------- Run ----------
try {
    await main();
} catch (err) {
    logger.error('Seeding failed', { error: safeError(err) });
    process.exitCode = 1;
} finally {
    // Always close the connection so the process can exit
    await disconnectDB();
}
