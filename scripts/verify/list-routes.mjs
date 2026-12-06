// verify-hh: prints the routes the product app mounts, as a JSON array
// ["GET /health", "POST /api/v1/auth/register", ...]. map-check runs it with `node --import tsx`,
// so it reads the source, not dist/.
import { createApp } from '../../src/core/loaders/app.ts';
import { resolveMounts } from '../../src/core/loaders/mountRoutes.ts';
import { mods } from '../../src/mods/index.ts';

const routes = [];
const add = (prefix, router) => {
    for (const layer of router.stack) {
        if (!layer.route) continue;
        const path = `${prefix}${layer.route.path}`.replace(/(.)\/$/, '$1');
        for (const method of Object.keys(layer.route.methods)) {
            routes.push(`${method.toUpperCase()} ${path}`);
        }
    }
};

add('', createApp().router);
// The same mounts that src/core/loaders/app.ts uses, including the /api/v2 fallback to v1
for (const { path, router } of resolveMounts(mods)) {
    add(path, router);
}
process.stdout.write(JSON.stringify(routes) + '\n');
process.exit(0);
