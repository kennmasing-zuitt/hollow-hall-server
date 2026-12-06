// migrate-mongo settings (tooling, run by `npm run migrate:*` and by `npm start` before the app).
// It reads MONGO_URI straight from the process environment, because the app's `env` module is
// TypeScript and the migrations must run without a build step. An empty URI is refused by
// migrate-mongo itself ("No `url` defined in config file!"), so nothing runs against a default.
// The database is the one named in the URI.
export default {
    mongodb: {
        url: process.env.MONGO_URI ?? '',
        options: {},
    },
    migrationsDir: 'migrations',
    changelogCollectionName: 'changelog',
    // One API instance runs the migrations at start-up, so no lock collection is used.
    lockTtl: 0,
    migrationFileExtension: '.js',
    useFileHash: false,
    moduleSystem: 'esm',
};
