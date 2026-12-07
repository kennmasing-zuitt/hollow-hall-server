// verify-hh `contract-check <page.html>` (EBS-69): compares the 41 method/path pairs of
// src/tests/integration/contract/endpoints.ts with the endpoint tables of the saved Confluence page
// "Hollow Hall — REST API endpoints" (page 28934155). It reads both as text, so it needs no network, no
// build and no running instance. It reports pairs missing in either direction, and a different access
// or success status. Run from the command line (`node scripts/verify/contract-check.mjs <page.html>`,
// exit 1 on a difference) or through `npm run verify -- contract-check <page.html>`.
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const DEFAULT_PAGE = join('src', 'tests', 'integration', 'contract', 'endpoints-page.html');
const FIXTURE = join('src', 'tests', 'integration', 'contract', 'endpoints.ts');
const ACCESS = [
    [/^public\b/i, 'public'],
    [/^signed in\b/i, 'signedIn'],
    [/^admin only\b/i, 'admin'],
];
const text = (html) =>
    html
        .replace(/<[^>]*>/g, ' ')
        .replace(/&nbsp;/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();

// The rows of the page tables whose first cell is an HTTP method
export function pageEndpoints(html) {
    const rows = [];
    for (const [, row] of html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/g)) {
        const cells = [...row.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/g)].map((m) => text(m[1]));
        const [method, path, access, responses = ''] = cells;
        if (!/^(GET|POST|PUT|PATCH|DELETE)$/.test(method ?? '') || !path?.startsWith('/')) continue;
        const kind = ACCESS.find(([re]) => re.test(access ?? ''))?.[1] ?? `unknown(${access})`;
        rows.push({
            method,
            path,
            access: kind,
            success: Number(/\b([1-5]\d\d)\b/.exec(responses)?.[1]),
        });
    }
    return rows;
}

// The row(...) lines of endpoints.ts
export function fixtureEndpoints(source) {
    return [...source.matchAll(/row\('([A-Z]+)', '([^']+)', '([A-Za-z]+)', (\d+)\)/g)].map((m) => ({
        method: m[1],
        path: m[2],
        access: m[3],
        success: Number(m[4]),
    }));
}

export function contractCheck(root, pageFile = DEFAULT_PAGE) {
    const pagePath = resolve(root, pageFile);
    if (!existsSync(pagePath)) return { ok: false, problems: [`no such page file: ${pageFile}`] };
    const page = pageEndpoints(readFileSync(pagePath, 'utf8'));
    const fixture = fixtureEndpoints(readFileSync(join(root, FIXTURE), 'utf8'));
    const key = (e) => `${e.method} ${e.path}`;
    const byKey = (list) => new Map(list.map((e) => [key(e), e]));
    const onPage = byKey(page);
    const inFixture = byKey(fixture);
    const problems = [];
    for (const k of onPage.keys())
        if (!inFixture.has(k)) problems.push(`on the page, missing in endpoints.ts: ${k}`);
    for (const k of inFixture.keys())
        if (!onPage.has(k)) problems.push(`in endpoints.ts, not on the page: ${k}`);
    for (const [k, p] of onPage) {
        const f = inFixture.get(k);
        if (!f) continue;
        if (f.access !== p.access)
            problems.push(`${k}: access is ${f.access} in endpoints.ts, ${p.access} on the page`);
        if (f.success !== p.success)
            problems.push(
                `${k}: success is ${f.success} in endpoints.ts, ${p.success} on the page`,
            );
    }
    if (page.length !== onPage.size) problems.push('the page lists a method/path pair twice');
    if (fixture.length !== inFixture.size)
        problems.push('endpoints.ts lists a method/path pair twice');
    return {
        ok: problems.length === 0,
        page: onPage.size,
        fixture: inFixture.size,
        problems,
    };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    const root = resolve(fileURLToPath(import.meta.url), '..', '..', '..');
    const result = contractCheck(root, process.argv[2] ?? DEFAULT_PAGE);
    process.stdout.write(JSON.stringify(result, null, 2) + '\n');
    process.exit(result.ok ? 0 : 1);
}
