import type { mongo } from 'mongoose';
import { CHANGELOG_COLLECTION } from '../core/db/migrationStatus.js';

// Host names that mean "this machine". A mongodb+srv URI is always remote.
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1']);

// The host names in a mongodb:// URI (several for a replica set), without user, port or database.
function hostsOf(uri: string): string[] | null {
    const match = /^mongodb:\/\/(?:[^/?]*@)?([^/?]+)/.exec(uri);
    if (!match?.[1]) return null;
    return match[1].split(',').map((host) => {
        const bracketed = /^\[([^\]]+)\]/.exec(host); // [::1]:27017
        return (bracketed?.[1] ?? host.replace(/:\d+$/, '')).toLowerCase();
    });
}

export function isLocalUri(uri: string): boolean {
    const hosts = hostsOf(uri);
    return hosts !== null && hosts.length > 0 && hosts.every((host) => LOCAL_HOSTS.has(host));
}

// Each function returns why the seed must not run, or null. The text never holds the URI.
export function seedRefusal({ isProduction }: { isProduction: boolean }): string | null {
    return isProduction ? 'Refusing to seed: NODE_ENV is production' : null;
}

// Seed data has a known admin password, so every seed run (not only --reset) stays on this machine.
export function localOnlyRefusal(uri: string): string | null {
    return isLocalUri(uri)
        ? null
        : 'Refusing to seed: the database host is not local (localhost, 127.0.0.1 or ::1)';
}

export function resetRefusal(uri: string): string | null {
    return isLocalUri(uri)
        ? null
        : 'Refusing --reset: the database host is not local (localhost, 127.0.0.1 or ::1)';
}

// Empties every collection except the migration changelog. Indexes stay, because deleting
// documents does not drop them. Domain data only: it never drops the database.
export async function resetDomainData(db: mongo.Db): Promise<string[]> {
    const cleared: string[] = [];
    for (const { name } of await db.listCollections({}, { nameOnly: true }).toArray()) {
        if (name === CHANGELOG_COLLECTION || name.startsWith('system.')) continue;
        await db.collection(name).deleteMany({});
        cleared.push(name);
    }
    return cleared;
}
