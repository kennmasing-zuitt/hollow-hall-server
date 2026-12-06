// verify-hh: prints the routes the product app mounts, as a JSON array
// ["GET /health", "POST /api/v1/auth/register", ...]. map-check runs it with `node --import tsx`,
// so it reads the source, not dist/.
import { createApp } from '../../src/core/loaders/app.ts';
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
// The same prefix that src/core/loaders/app.ts gives each module router
for (const mod of mods) {
    for (const [version, router] of Object.entries(mod.routers)) {
        add(`/api/${version}${mod.basePath}`, router);
    }
}
process.stdout.write(JSON.stringify(routes) + '\n');
process.exit(0);
