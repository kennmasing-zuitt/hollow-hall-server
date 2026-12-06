// Runs migrate-mongo's programmatic API against any database URI (tests and global setup).
// The CLI (`npm run migrate:*`) uses migrate-mongo-config.js; this builds the same settings
// for a given URI and migrations folder.
import { config, database, down, status, up, type MigrationStatusItem } from 'migrate-mongo';
import { MIGRATIONS_DIR } from '../core/db/migrationStatus.js';

async function withMigrate<T>(
    uri: string,
    migrationsDir: string,
    run: (db: Awaited<ReturnType<typeof database.connect>>) => Promise<T>,
): Promise<T> {
    // migrate-mongo keeps its settings in a module-level value, so set them for every call
    config.set({
        mongodb: { url: uri, options: {} },
        migrationsDir,
        changelogCollectionName: 'changelog',
        lockTtl: 0,
        migrationFileExtension: '.js',
        useFileHash: false,
        moduleSystem: 'esm',
    });
    const connection = await database.connect();
    try {
        return await run(connection);
    } finally {
        await connection.client.close();
    }
}

export const migrateUp = (uri: string, dir: string = MIGRATIONS_DIR): Promise<string[]> =>
    withMigrate(uri, dir, ({ db, client }) => up(db, client));

export const migrateDown = (uri: string, dir: string = MIGRATIONS_DIR): Promise<string[]> =>
    withMigrate(uri, dir, ({ db, client }) => down(db, client));

export const migrateStatus = (
    uri: string,
    dir: string = MIGRATIONS_DIR,
): Promise<MigrationStatusItem[]> => withMigrate(uri, dir, ({ db }) => status(db));
