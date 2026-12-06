import { readdir } from 'node:fs/promises';
import { isDeepStrictEqual } from 'node:util';
import { fileURLToPath } from 'node:url';
import type { mongo } from 'mongoose';
import { REQUIRED_INDEXES, type RequiredIndex } from './requiredIndexes.js';

// `migrations/` at the repository root. src/core/db and dist/core/db are both three levels deep.
export const MIGRATIONS_DIR = fileURLToPath(new URL('../../../migrations', import.meta.url));
export const CHANGELOG_COLLECTION = 'changelog';

// Migration files that the changelog does not list yet, in run order. It reads the folder
// once per call: call it at start-up or in tooling, not in a request.
export async function pendingMigrations(
    db: mongo.Db,
    migrationsDir: string = MIGRATIONS_DIR,
): Promise<string[]> {
    const files = (await readdir(migrationsDir)).filter((file) => file.endsWith('.js')).sort();
    const applied = await db
        .collection<{ fileName: string }>(CHANGELOG_COLLECTION)
        .find({}, { projection: { fileName: 1 } })
        .toArray();
    const done = new Set(applied.map((item) => item.fileName));
    return files.filter((file) => !done.has(file));
}

interface StoredIndex {
    name: string;
    key: Record<string, number>;
    unique?: boolean;
    partialFilterExpression?: Record<string, unknown>;
    expireAfterSeconds?: number;
}

async function storedIndexes(db: mongo.Db, collection: string): Promise<StoredIndex[]> {
    try {
        return (await db.collection(collection).listIndexes().toArray()) as StoredIndex[];
    } catch (err) {
        // The collection does not exist, so it has no indexes
        if ((err as { codeName?: string }).codeName === 'NamespaceNotFound') return [];
        throw err;
    }
}

function differences(wanted: RequiredIndex, found: StoredIndex): string[] {
    const out: string[] = [];
    if (!isDeepStrictEqual(Object.entries(found.key), Object.entries(wanted.key))) {
        out.push('key');
    }
    if ((found.unique ?? false) !== (wanted.unique ?? false)) out.push('unique');
    if (!isDeepStrictEqual(found.partialFilterExpression, wanted.partial)) out.push('partial');
    if (found.expireAfterSeconds !== wanted.ttlSeconds) out.push('ttl');
    return out;
}

// One line for each required index that is missing or has other options. [] means all is well.
export async function indexProblems(
    db: mongo.Db,
    required: readonly RequiredIndex[] = REQUIRED_INDEXES,
): Promise<string[]> {
    const problems: string[] = [];
    for (const wanted of required) {
        const found = (await storedIndexes(db, wanted.collection)).find(
            (index) => index.name === wanted.name,
        );
        if (!found) {
            problems.push(`missing index ${wanted.collection}.${wanted.name}`);
            continue;
        }
        const different = differences(wanted, found);
        if (different.length) {
            problems.push(
                `index ${wanted.collection}.${wanted.name} differs (${different.join(', ')})`,
            );
        }
    }
    return problems;
}
