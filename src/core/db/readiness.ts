import mongoose from 'mongoose';
import { indexProblems, pendingMigrations } from './migrationStatus.js';

export interface HelloResult {
    setName?: string;
    isWritablePrimary?: boolean;
}

// Thrown when the database cannot take traffic. `problems` are fixed texts made by this code
// (no URI, no data), so start-up may log them.
export class DatabaseNotReadyError extends Error {
    readonly code = 'DB_NOT_READY';
    constructor(readonly problems: string[]) {
        super('Database is not ready.');
        this.name = 'DatabaseNotReadyError';
    }
}

// Transactions need a replica set with a writable primary. A standalone server is not ready.
export function transactionProblems(hello: HelloResult): string[] {
    const problems: string[] = [];
    if (!hello.setName) problems.push('MongoDB is not a replica set (transactions need one)');
    else if (hello.isWritablePrimary !== true) problems.push('MongoDB has no writable primary');
    return problems;
}

export function assertTransactionReady(hello: HelloResult): void {
    const problems = transactionProblems(hello);
    if (problems.length) throw new DatabaseNotReadyError(problems);
}

// The three facts that make up "ready". Tests give their own; the default asks the live connection.
export interface ReadinessProbe {
    hello(): Promise<HelloResult>;
    pendingMigrations(): Promise<string[]>;
    indexProblems(): Promise<string[]>;
}

function connectionDb(): mongoose.mongo.Db {
    const { db } = mongoose.connection;
    if (!db) throw new DatabaseNotReadyError(['MongoDB is not connected']);
    return db;
}

export function connectionProbe(): ReadinessProbe {
    return {
        hello: async () => (await connectionDb().admin().command({ hello: 1 })) as HelloResult,
        pendingMigrations: () => pendingMigrations(connectionDb()),
        indexProblems: () => indexProblems(connectionDb()),
    };
}

// Start-up gate: a replica set primary, every migration applied, every required index present.
export async function checkDatabaseReady(probe: ReadinessProbe = connectionProbe()): Promise<void> {
    const problems = transactionProblems(await probe.hello());
    // Without a replica set the other answers do not matter; report this one alone
    if (problems.length === 0) {
        const pending = await probe.pendingMigrations();
        problems.push(...pending.map((file) => `pending migration ${file}`));
        // Indexes only make sense once the migrations ran
        if (pending.length === 0) problems.push(...(await probe.indexProblems()));
    }
    if (problems.length) throw new DatabaseNotReadyError(problems);
}
