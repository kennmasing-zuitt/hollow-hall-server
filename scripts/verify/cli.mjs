#!/usr/bin/env node
// verify CLI entry point (shared core). Generic commands live here; project.mjs adds the
// project's own (sign-in, flows, layout checks). Run `npm run verify -- help`.
//
// Source of truth: Hermes skill `verify-core` (templates/cli.mjs). verify-core version: 1
import { fileURLToPath } from "node:url";
import { dirname, join, relative, resolve } from "node:path";
import {
    Instance,
    VerifyError,
    connectPage,
    evidenceDir,
    isAlive,
    parseArgs,
    print,
    slug,
    sourceRevision,
    stamp,
    startChrome,
    widths,
} from "./core.mjs";
import project from "./project.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const instance = new Instance(root);
const rel = (path) => relative(root, path);

// Opens the page, runs fn(page, state), closes the connection. Adds console errors to the result.
async function withPage(fn) {
    const state = instance.require();
    const page = await connectPage(state);
    try {
        const result = await fn(page, state);
        if (page.consoleErrors.length) result.consoleErrors = page.consoleErrors.slice(0, 10);
        return result;
    } finally {
        page.close();
    }
}

const generic = {
    async up(args) {
        const existing = instance.read();
        if (existing && Object.values(existing.processes).every((p) => isAlive(p.pid))) {
            return {
                ok: true,
                note: "Already running. Use `down` first to restart.",
                ...summary(existing),
            };
        }
        if (existing) await instance.stop(existing);
        const label = args.label ?? stamp();
        const app = await project.startApp(instance, args);
        const chrome = await startChrome(instance);
        const state = {
            project: project.name,
            base: app.base,
            revision: app.revision,
            builtAt: new Date().toISOString(),
            label,
            evidence: rel(evidenceDir(instance, label)),
            processes: {
                app: { pid: app.pid, log: app.log },
                chrome: { pid: chrome.pid, log: chrome.log },
            },
            chrome: { port: chrome.port },
            chromeProfile: chrome.profile,
        };
        instance.write(state);
        await withPage((page) => page.navigate(state.base).then(() => ({})));
        return { ok: true, ...summary(state) };
    },

    async doctor() {
        const state = instance.read();
        if (!state)
            return { ok: false, checks: [{ check: "instance", ok: false }], hint: "Run `up`." };
        const checks = [];
        for (const [name, proc] of Object.entries(state.processes)) {
            checks.push({ check: `${name} process ${proc.pid}`, ok: isAlive(proc.pid) });
        }
        checks.push(await httpCheck("app answers", state.base));
        checks.push(
            await httpCheck("chrome answers", `http://127.0.0.1:${state.chrome.port}/json/version`),
        );
        const now = sourceRevision(root);
        checks.push({
            check: "build matches the source",
            ok: now === state.revision,
            detail:
                now === state.revision
                    ? state.revision
                    : `built ${state.revision}, source now ${now}`,
            ...(now === state.revision ? {} : { hint: "Run `down` then `up` to rebuild." }),
        });
        if (checks.every((c) => c.ok)) {
            checks.push(
                ...(await withPage((page) => project.doctor(page, state)).then((r) => r.checks)),
            );
        }
        const ok = checks.every((c) => c.ok);
        return {
            ok,
            ...summary(state),
            checks,
            ...(ok ? {} : { hint: "Fix the first failing check, or run `down` then `up`." }),
        };
    },

    async down(args) {
        const state = instance.read();
        if (!state) return { ok: true, note: "Nothing to stop." };
        const dryRun = Boolean(args["dry-run"]);
        const actions = await instance.stop(state, { dryRun });
        return { ok: true, dryRun, actions, evidenceKept: state.evidence };
    },

    // Moves inside the app without a reload (mock data lives in page memory).
    go(args) {
        const path = need(args._[0], "a path, e.g. go /events");
        return withPage(async (page) => ({ ok: true, ...(await project.go(page, path)) }));
    },

    shot(args) {
        return withPage(async (page, state) => {
            if (args._[0]) await project.go(page, args._[0]);
            const dir = join(root, state.evidence);
            const name = args.name ?? slug(await page.run("location.pathname"));
            const files = [];
            for (const width of widths(args.width, project.defaultWidths)) {
                await page.setWidth(width);
                await project.settle(page);
                files.push(
                    ...(await page.screenshot(join(dir, `${name}-${width}.png`), {
                        full: Boolean(args.full),
                    })),
                );
            }
            return {
                ok: true,
                path: await page.run("location.pathname + location.search"),
                files: files.map(rel),
            };
        });
    },

    // Visible text of the page or of one element: a quick check of what a user would read.
    text(args) {
        return withPage(async (page) => {
            const sel = JSON.stringify(args._[0] ?? "body");
            const text = await page.run(`document.querySelector(${sel})?.innerText ?? null`);
            if (text === null) throw new VerifyError(`No element matches ${args._[0]}.`);
            return {
                ok: true,
                path: await page.run("location.pathname + location.search"),
                text: text.slice(0, 4000),
            };
        });
    },

    eval(args) {
        const expression = need(args._.join(" "), "a JavaScript expression");
        return withPage(async (page) => ({ ok: true, value: await page.run(expression) }));
    },

    // Reloads the page: clears in-memory state (mock data, sign-in).
    reset() {
        return withPage(async (page, state) => {
            await page.navigate(state.base);
            return { ok: true, note: "Page reloaded; in-memory state is back to the start." };
        });
    },

    help() {
        const lines = [
            "up [--label <name>] [--no-build]   build, serve and open headless Chrome (evidence goes to .verify/evidence/<label>/)",
            "doctor                             is this instance worth driving? (processes, ports, build freshness, app)",
            "down [--dry-run]                   stop what `up` started; evidence is kept",
            "go <path>                          move inside the app (no reload)",
            "shot [path] [--width 390,1440] [--full] [--name n]   screenshots into the evidence folder",
            "text [selector]                    visible text of the page or an element",
            "eval <expression>                  run JavaScript in the page",
            "reset                              reload the page (clears in-memory state)",
            ...project.help,
        ];
        return {
            ok: true,
            project: project.name,
            usage: "npm run verify -- <command> [args]",
            commands: lines,
        };
    },
};

function summary(state) {
    return {
        project: state.project,
        base: state.base,
        revision: state.revision,
        evidence: state.evidence,
    };
}

async function httpCheck(check, url) {
    try {
        const res = await fetch(url);
        return { check, ok: res.ok, detail: `${url} -> HTTP ${res.status}` };
    } catch (err) {
        return { check, ok: false, detail: `${url} -> ${err.cause?.code ?? err.message}` };
    }
}

function need(value, what) {
    if (!value) throw new VerifyError(`Missing ${what}.`, "Run `help` for usage.");
    return value;
}

async function main() {
    const [command = "help", ...rest] = process.argv.slice(2);
    const args = parseArgs(rest);
    const handler = generic[command] ?? project.commands[command];
    if (!handler)
        throw new VerifyError(`Unknown command "${command}".`, "Run `help` for the list.");
    const result = await handler(args, { instance, root, withPage, rel });
    print(result);
    process.exit(result.ok === false ? 1 : 0);
}

main().catch((err) => {
    print({ ok: false, error: err.message, ...(err.hint ? { hint: err.hint } : {}) });
    process.exit(1);
});
