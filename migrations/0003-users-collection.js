// 0003: the user model moves from the old collection `User` to `users` (ERD v7, EBS-55).
// Old document: { name, email, password (bcrypt hash), roles: [{ key: 'appAdmin' | 'user' }] }.
// New document: { firstName, lastName, email, passwordHash, role: 'admin' | 'customer' }.
// The `_id` stays the same, so existing sessions keep pointing at the right user. The unique
// `users.email` index comes from 0001.
// `name` is split at its last space. A name with one word (or too long a part) cannot be split
// without guessing, so the migration stops, lists the ids, and changes nothing: a person fixes
// those documents and runs it again. Pre-launch databases only hold seed users.
// `down` copies the users back to `User` (mobile, city and photoUrl are lost) and empties `users`.

const OLD = 'User';
const NEW = 'users';

function splitName(name) {
    if (typeof name !== 'string') return null;
    const clean = name.trim().replace(/\s+/g, ' ');
    const cut = clean.lastIndexOf(' ');
    if (cut < 1) return null;
    const firstName = clean.slice(0, cut);
    const lastName = clean.slice(cut + 1);
    return firstName.length <= 50 && lastName.length <= 50 ? { firstName, lastName } : null;
}

async function collectionExists(db, name) {
    return (await db.listCollections({ name }, { nameOnly: true }).toArray()).length > 0;
}

export async function up(db) {
    if (!(await collectionExists(db, OLD))) return;
    const old = await db.collection(OLD).find({}).toArray();

    const problems = [];
    const converted = [];
    for (const doc of old) {
        const names = splitName(doc.name);
        if (!names || typeof doc.password !== 'string' || typeof doc.email !== 'string') {
            problems.push(String(doc._id));
            continue;
        }
        const now = new Date();
        converted.push({
            _id: doc._id,
            ...names,
            email: doc.email,
            passwordHash: doc.password,
            role: (doc.roles ?? []).some((r) => r?.key === 'appAdmin') ? 'admin' : 'customer',
            createdAt: doc.createdAt ?? now,
            updatedAt: doc.updatedAt ?? now,
        });
    }
    if (problems.length > 0) {
        throw new Error(
            `Cannot move ${problems.length} user(s) from "${OLD}" to "${NEW}": ` +
                `a one-word or over-long name, or a missing email or password. Fix these _id values ` +
                `and run the migration again: ${problems.join(', ')}`,
        );
    }

    const users = db.collection(NEW);
    for (const doc of converted) {
        // A second run, or a half-finished one, copies nothing twice
        await users.updateOne({ _id: doc._id }, { $setOnInsert: doc }, { upsert: true });
    }
    await db.collection(OLD).drop();
}

export async function down(db) {
    const users = await db.collection(NEW).find({}).toArray();
    if (users.length > 0) {
        const old = db.collection(OLD);
        for (const doc of users) {
            await old.updateOne(
                { _id: doc._id },
                {
                    $setOnInsert: {
                        _id: doc._id,
                        name: `${doc.firstName} ${doc.lastName}`,
                        email: doc.email,
                        password: doc.passwordHash,
                        roles:
                            doc.role === 'admin'
                                ? [{ key: 'appAdmin' }, { key: 'user' }]
                                : [{ key: 'user' }],
                        createdAt: doc.createdAt,
                        updatedAt: doc.updatedAt,
                        __v: 0,
                    },
                },
                { upsert: true },
            );
        }
        await db.collection(NEW).deleteMany({});
    }
}
