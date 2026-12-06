// migrate-mongo ships no types. Only the parts of its programmatic API that this repo uses.
declare module 'migrate-mongo' {
    import type { mongo } from 'mongoose';

    export interface MigrateMongoConfig {
        mongodb: { url: string; databaseName?: string; options?: Record<string, unknown> };
        migrationsDir: string;
        changelogCollectionName: string;
        lockTtl?: number;
        migrationFileExtension?: string;
        useFileHash?: boolean;
        moduleSystem?: 'commonjs' | 'esm';
    }

    export interface MigrationStatusItem {
        fileName: string;
        appliedAt: string; // an ISO date, or "PENDING"
    }

    export const config: { set(content: MigrateMongoConfig): void };
    export const database: {
        connect(): Promise<{ client: mongo.MongoClient; db: mongo.Db }>;
    };
    export function up(db: mongo.Db, client: mongo.MongoClient): Promise<string[]>;
    export function down(db: mongo.Db, client: mongo.MongoClient): Promise<string[]>;
    export function status(db: mongo.Db): Promise<MigrationStatusItem[]>;
}
