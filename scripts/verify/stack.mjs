// verify-hh: the server stack that `up` starts as one process group.
// 1. A private mongod (single-node replica set rs0) on VERIFY_DB_PORT, data in VERIFY_DB_PATH.
// 2. The pending migrations (migrate-mongo up), run to the end before the server starts.
// 3. The mail catcher (mailcatcher.mjs): the SMTP server that the API sends to (EBS-70).
// 4. The built server (node dist/server.js) with the environment that `up` passed in.
// `down` stops the whole group by its pid, so both processes end together.
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import mongoose from 'mongoose';

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const { VERIFY_MONGOD, VERIFY_DB_PORT, VERIFY_DB_PATH } = process.env;
const children = [];

function run(label, cmd, args, env = process.env) {
    const child = spawn(cmd, args, { stdio: 'inherit', env });
    children.push(child);
    child.on('exit', (code, signal) => {
        console.log(`[stack] ${label} ended (code ${code}, signal ${signal})`);
        stop(code ?? 1);
    });
    return child;
}

// The group leader stays alive until its children are gone, so `down` never leaves one behind.
let stopping = false;
async function stop(code) {
    if (stopping) return;
    stopping = true;
    const running = () => children.filter((c) => c.exitCode === null && c.signalCode === null);
    for (const child of running()) child.kill('SIGTERM');
    for (let i = 0; i < 20 && running().length; i++) await sleep(100);
    for (const child of running()) child.kill('SIGKILL');
    for (let i = 0; i < 20 && running().length; i++) await sleep(100);
    process.exit(code);
}

process.on('SIGTERM', () => stop(0));
process.on('SIGINT', () => stop(0));

async function startReplicaSet() {
    run('mongod', VERIFY_MONGOD, [
        '--replSet',
        'rs0',
        '--bind_ip',
        '127.0.0.1',
        '--port',
        VERIFY_DB_PORT,
        '--dbpath',
        VERIFY_DB_PATH,
        '--wiredTigerCacheSizeGB',
        '0.25',
        '--quiet',
        // EBS-69: mongod writes a slow operation WITH its values (names, mobile) into the same log
        // file as the API, and `flow logging` greps that file for sentinels. A slow first query
        // made it fail by chance (seen once), so the slow-operation log is off for this private mongod.
        '--slowms',
        '600000',
    ]);
    const host = `127.0.0.1:${VERIFY_DB_PORT}`;
    for (let i = 0; i < 150; i++) {
        let conn;
        try {
            conn = await mongoose
                .createConnection(`mongodb://${host}/admin?directConnection=true`, {
                    serverSelectionTimeoutMS: 500,
                })
                .asPromise();
            const admin = conn.db.admin();
            const hello = await admin.command({ hello: 1 });
            if (hello.isWritablePrimary) return;
            if (!hello.setName) {
                await admin.command({
                    replSetInitiate: { _id: 'rs0', members: [{ _id: 0, host }] },
                });
            }
        } catch {
            // mongod is not answering yet, or the replica set is still electing
        } finally {
            await conn?.close();
        }
        await sleep(200);
    }
    throw new Error(`mongod on ${host} did not become primary`);
}

// The same step `npm start` runs before the app. The repository root is the working directory
// of this process, where migrate-mongo-config.js and migrations/ are.
function migrate() {
    return new Promise((resolve, reject) => {
        const bin = join('node_modules', 'migrate-mongo', 'bin', 'migrate-mongo.js');
        const child = spawn(process.execPath, [bin, 'up'], { stdio: 'inherit', env: process.env });
        children.push(child);
        child.on('error', reject);
        child.on('exit', (code) =>
            code === 0 ? resolve() : reject(new Error(`migrate-mongo up failed (code ${code})`)),
        );
    });
}

try {
    await startReplicaSet();
    console.log('[stack] replica set rs0 is primary');
    await migrate();
    console.log('[stack] migrations applied');
    run('mail', process.execPath, [join('scripts', 'verify', 'mailcatcher.mjs')]);
    run('server', process.execPath, ['dist/server.js']);
} catch (err) {
    console.log(`[stack] ${err.message}`);
    stop(1);
}
