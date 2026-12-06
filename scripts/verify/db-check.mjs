// verify-hh: asks the verify database the same two questions the API asks at start-up: is a
// migration pending, and is a required index missing or different. Prints one JSON line:
// {"pending": [...], "indexProblems": [...]}. doctor runs it with `node --import tsx`, so it
// reads the source (src/core/db), the same code as the server.
import mongoose from 'mongoose';
import { indexProblems, pendingMigrations } from '../../src/core/db/migrationStatus.ts';

const conn = await mongoose
    .createConnection(process.env.MONGO_URI, { serverSelectionTimeoutMS: 3000 })
    .asPromise();
let out;
try {
    out = {
        pending: await pendingMigrations(conn.db),
        indexProblems: await indexProblems(conn.db),
    };
} finally {
    await conn.close();
}
process.stdout.write(JSON.stringify(out) + '\n');
process.exit(0);
