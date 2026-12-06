// verify core: the shared half of a project's verify CLI (see the verify-hh skill).
// It owns the parts every web project needs: one isolated instance per checkout (app server +
// headless Chrome), a doctor, screenshots, an evidence folder that survives `down`, and JSON
// output. The project layer (project.mjs) says how to build, serve, sign in and run flows.
//
// Source of truth: Hermes skill `verify-core` (templates/core.mjs). Copy it, don't fork it.
// verify-core version: 1
//
// No dependencies: Node 22 has fetch and WebSocket built in.
import { spawn, execFileSync } from "node:child_process";
import {
    closeSync,
    existsSync,
    mkdirSync,
    openSync,
    readdirSync,
    readFileSync,
    rmSync,
} from "node:fs";
import { writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { homedir, tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";

export const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

// ---------- arguments and output ----------

// `a b --width 390,1440 --full --as admin` -> { _: ["a", "b"], width: "390,1440", full: true, as: "admin" }
export function parseArgs(argv) {
    const args = { _: [] };
    for (let i = 0; i < argv.length; i++) {
        const arg = argv[i];
        if (!arg.startsWith("--")) {
            args._.push(arg);
            continue;
        }
        const [key, inline] = arg.slice(2).split("=", 2);
        if (inline !== undefined) args[key] = inline;
        else if (i + 1 < argv.length && !argv[i + 1].startsWith("--")) args[key] = argv[++i];
        else args[key] = true;
    }
    return args;
}

// Every command prints exactly one JSON object. A failure carries what to do next.
export class VerifyError extends Error {
    constructor(message, hint) {
        super(message);
        this.hint = hint;
    }
}

export function print(result) {
    process.stdout.write(JSON.stringify(result, null, 2) + "\n");
}

// ---------- the instance (state lives in <root>/.verify/) ----------

export class Instance {
    constructor(root) {
        this.root = resolve(root);
        this.dir = join(this.root, ".verify");
        this.stateFile = join(this.dir, "state.json");
    }

    read() {
        if (!existsSync(this.stateFile)) return null;
        return JSON.parse(readFileSync(this.stateFile, "utf8"));
    }

    write(state) {
        mkdirSync(this.dir, { recursive: true });
        writeFileSync(this.stateFile, JSON.stringify(state, null, 2) + "\n");
    }

    require() {
        const state = this.read();
        if (!state) throw new VerifyError("No instance is running here.", "Run `up` first.");
        return state;
    }

    // Starts a long-lived process in its own process group; output goes to .verify/logs/.
    start(name, cmd, args, env = {}) {
        mkdirSync(join(this.dir, "logs"), { recursive: true });
        const logFile = join(this.dir, "logs", `${name}.log`);
        const fd = openSync(logFile, "w");
        const child = spawn(cmd, args, {
            cwd: this.root,
            detached: true,
            stdio: ["ignore", fd, fd],
            env: { ...process.env, ...env },
        });
        child.unref();
        closeSync(fd);
        return { pid: child.pid, log: relative(this.root, logFile) };
    }

    // Stops only the processes this instance started (by pid group), never by name.
    async stop(state, { dryRun = false } = {}) {
        const actions = [];
        for (const [name, proc] of Object.entries(state.processes ?? {})) {
            const alive = isAlive(proc.pid);
            actions.push({ name, pid: proc.pid, alive, action: alive ? "kill group" : "none" });
            if (!dryRun && alive) {
                try {
                    process.kill(-proc.pid, "SIGTERM");
                } catch {
                    try {
                        process.kill(proc.pid, "SIGTERM");
                    } catch {
                        // already gone
                    }
                }
            }
        }
        const profile = state.chromeProfile;
        actions.push({ name: "chrome profile", path: profile, action: "delete folder" });
        actions.push({
            name: "state file",
            path: relative(this.root, this.stateFile),
            action: "delete",
        });
        if (!dryRun) {
            if (profile && profile.startsWith(this.dir)) {
                const procs = Object.values(state.processes ?? {});
                for (let i = 0; i < 30 && procs.some((p) => isAlive(p.pid)); i++) await sleep(100);
                rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
            }
            rmSync(this.stateFile, { force: true });
        }
        return actions;
    }
}

export function isAlive(pid) {
    if (!pid) return false;
    try {
        process.kill(pid, 0);
        return true;
    } catch {
        return false;
    }
}

export function freePort() {
    return new Promise((done, fail) => {
        const server = createServer();
        server.unref();
        server.on("error", fail);
        server.listen(0, "127.0.0.1", () => {
            const { port } = server.address();
            server.close(() => done(port));
        });
    });
}

export async function waitForHttp(url, label, { tries = 150, ok = (res) => res.ok } = {}) {
    let last = "no answer";
    for (let i = 0; i < tries; i++) {
        try {
            const res = await fetch(url);
            if (ok(res)) return res;
            last = `HTTP ${res.status}`;
        } catch (err) {
            last = err.cause?.code ?? err.message;
        }
        await sleep(200);
    }
    throw new VerifyError(
        `${label} did not answer at ${url} (${last}).`,
        "Read the log in .verify/logs/.",
    );
}

// The source revision a build came from: HEAD, plus a tree id of the working files when they
// differ from HEAD (tracked and untracked, ignored files excluded). Same files, same id.
export function sourceRevision(root) {
    const git = (args, env = {}) =>
        execFileSync("git", args, { cwd: root, env: { ...process.env, ...env } })
            .toString()
            .trim();
    try {
        const head = git(["rev-parse", "--short", "HEAD"]);
        const index = join(tmpdir(), `verify-index-${process.pid}`);
        try {
            git(["read-tree", "HEAD"], { GIT_INDEX_FILE: index });
            git(["add", "-A"], { GIT_INDEX_FILE: index });
            const tree = git(["write-tree"], { GIT_INDEX_FILE: index });
            const headTree = git(["rev-parse", "HEAD^{tree}"]);
            return tree === headTree ? head : `${head}+changes:${tree.slice(0, 8)}`;
        } finally {
            rmSync(index, { force: true });
        }
    } catch {
        return "unknown";
    }
}

// ---------- Chrome ----------

export function findChrome() {
    if (process.env.CHROME_BIN && existsSync(process.env.CHROME_BIN)) return process.env.CHROME_BIN;
    const root = join(homedir(), ".cache", "ms-playwright");
    if (existsSync(root)) {
        const folders = readdirSync(root)
            .filter((name) => name.startsWith("chromium"))
            .sort()
            .reverse();
        for (const folder of folders) {
            const base = join(root, folder);
            for (const sub of readdirSync(base)) {
                for (const bin of ["chrome-headless-shell", "chrome"]) {
                    const path = join(base, sub, bin);
                    if (existsSync(path)) return path;
                }
            }
        }
    }
    return null;
}

export async function startChrome(instance) {
    const chrome = findChrome();
    if (!chrome) {
        throw new VerifyError(
            "No Chrome found.",
            "Set CHROME_BIN, or install one under ~/.cache/ms-playwright (npx playwright install chromium-headless-shell).",
        );
    }
    const port = await freePort();
    const profile = join(instance.dir, "chrome-profile");
    rmSync(profile, { recursive: true, force: true });
    const proc = instance.start("chrome", chrome, [
        "--headless",
        "--no-sandbox",
        "--disable-gpu",
        "--hide-scrollbars",
        `--remote-debugging-port=${port}`,
        `--user-data-dir=${profile}`,
        "about:blank",
    ]);
    await waitForHttp(`http://127.0.0.1:${port}/json/version`, "Chrome");
    return { ...proc, port, profile };
}

// A small DevTools client on the instance's one page. Emulation settings last only while this
// connection is open, so each command sets the width it needs.
export async function connectPage(state) {
    const list = await (await fetch(`http://127.0.0.1:${state.chrome.port}/json/list`)).json();
    const target = list.find((t) => t.type === "page");
    if (!target) throw new VerifyError("Chrome has no page open.", "Run `down` then `up`.");
    const ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((done, fail) => {
        ws.onopen = done;
        ws.onerror = () => fail(new VerifyError("DevTools connection failed.", "Run `doctor`."));
    });
    let nextId = 0;
    const pending = new Map();
    const consoleErrors = [];
    ws.onmessage = (event) => {
        const msg = JSON.parse(event.data);
        if (msg.method === "Runtime.exceptionThrown") {
            consoleErrors.push(msg.params.exceptionDetails?.exception?.description ?? "exception");
        }
        if (msg.method === "Runtime.consoleAPICalled" && msg.params.type === "error") {
            consoleErrors.push(
                msg.params.args.map((a) => a.value ?? a.description ?? "").join(" "),
            );
        }
        if (!msg.id) return;
        const call = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) call.fail(new VerifyError(`${call.method}: ${msg.error.message}`));
        else call.done(msg.result);
    };
    const send = (method, params = {}) =>
        new Promise((done, fail) => {
            const id = ++nextId;
            pending.set(id, { done, fail, method });
            ws.send(JSON.stringify({ id, method, params }));
        });
    await send("Page.enable");
    await send("Runtime.enable");

    const page = {
        send,
        consoleErrors,
        close: () => ws.close(),
        // Runs an expression in the page and returns its value (promises are awaited).
        async run(expression) {
            const res = await send("Runtime.evaluate", {
                expression,
                awaitPromise: true,
                returnByValue: true,
            });
            if (res.exceptionDetails) {
                const text =
                    res.exceptionDetails.exception?.description ?? res.exceptionDetails.text;
                throw new VerifyError(`Page script failed: ${text}`);
            }
            return res.result.value;
        },
        // Waits until the expression is truthy; on timeout says what the page shows.
        async until(expression, label, timeoutMs = 10000) {
            const end = Date.now() + timeoutMs;
            while (Date.now() < end) {
                if (await page.run(`Boolean(${expression})`)) return;
                await sleep(100);
            }
            const shown = await page.run(
                `location.pathname + " :: " + document.body.innerText.slice(0, 300)`,
            );
            throw new VerifyError(`Timed out waiting for ${label}. The page shows: ${shown}`);
        },
        waitFor(selector, timeoutMs) {
            return page.until(
                `document.querySelector(${JSON.stringify(selector)})`,
                `"${selector}"`,
                timeoutMs,
            );
        },
        async setWidth(width, height = width <= 600 ? 844 : 900) {
            await send("Emulation.setDeviceMetricsOverride", {
                width,
                height,
                deviceScaleFactor: 1,
                mobile: width <= 600,
            });
            await sleep(250);
        },
        async navigate(url) {
            await send("Page.navigate", { url });
            await sleep(300);
            await page.until(`document.readyState === "complete"`, "page load");
        },
        // Viewport shot, plus a full-page shot when full is set. Returns the file paths.
        async screenshot(file, { full = false } = {}) {
            const files = [];
            const shot = await send("Page.captureScreenshot", { format: "png" });
            writeFileSync(file, Buffer.from(shot.data, "base64"));
            files.push(file);
            if (full) {
                const metrics = await send("Page.getLayoutMetrics");
                const size = metrics.cssContentSize ?? metrics.contentSize;
                const whole = await send("Page.captureScreenshot", {
                    format: "png",
                    captureBeyondViewport: true,
                    clip: {
                        x: 0,
                        y: 0,
                        width: size.width,
                        height: Math.ceil(size.height),
                        scale: 1,
                    },
                });
                const fullFile = file.replace(/\.png$/, "-full.png");
                writeFileSync(fullFile, Buffer.from(whole.data, "base64"));
                files.push(fullFile);
            }
            return files;
        },
    };
    return page;
}

// ---------- evidence ----------

export function stamp(date = new Date()) {
    const p = (n) => String(n).padStart(2, "0");
    return `${date.getFullYear()}${p(date.getMonth() + 1)}${p(date.getDate())}-${p(date.getHours())}${p(date.getMinutes())}${p(date.getSeconds())}`;
}

export function slug(text) {
    return (
        String(text)
            .replace(/^\/+/, "")
            .replace(/[^a-zA-Z0-9]+/g, "-")
            .replace(/^-|-$/g, "")
            .toLowerCase() || "home"
    );
}

// Evidence lives outside the instance's working files, so `down` never deletes it.
export function evidenceDir(instance, label) {
    const dir = join(instance.dir, "evidence", label);
    mkdirSync(dir, { recursive: true });
    return dir;
}

export function widths(value, fallback) {
    const list = String(value ?? fallback)
        .split(",")
        .map((w) => Number(w.trim()))
        .filter((w) => Number.isInteger(w) && w >= 200 && w <= 7680);
    if (!list.length)
        throw new VerifyError(
            `Bad --width "${value}".`,
            "Use pixel widths, e.g. --width 390,1440.",
        );
    return list;
}
