// Starts the presentation server (light-server), plus the arcade server when
// ../arcade (https://github.com/fidian/arcade) is checked out next to this repo.
// Usage: bun run start   (from the presentations folder)
import { existsSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dir, "..");
const arcadeDir = process.env.ARCADE_DIR ?? join(root, "..", "arcade");

const procs = [
    {
        name: "slides",
        color: "\x1b[36m",
        cmd: [
            join(root, "node_modules/.bin/light-server"),
            "-s", ".",
            "-p", process.env.SLIDES_PORT ?? "4000",
            ...(process.env.NO_OPEN ? [] : ["-o"]),
            "-w", "js/*, css/*, **/index.html",
        ],
        cwd: root,
    },
];
if (existsSync(join(arcadeDir, "server/index.ts"))) {
    procs.push({ name: "arcade", color: "\x1b[35m", cmd: [process.execPath, "server/index.ts"], cwd: arcadeDir });
} else {
    console.log(`Arcade not found at ${arcadeDir}; starting slides only.`);
}

const children: ReturnType<typeof Bun.spawn>[] = [];
let stopping = false;

async function pipe(stream: ReadableStream<Uint8Array>, prefix: string) {
    const decoder = new TextDecoder();
    let buf = "";
    for await (const chunk of stream) {
        buf += decoder.decode(chunk, { stream: true });
        let nl: number;
        while ((nl = buf.indexOf("\n")) >= 0) {
            console.log(prefix + buf.slice(0, nl));
            buf = buf.slice(nl + 1);
        }
    }
    if (buf) console.log(prefix + buf);
}

function stopAll(code = 0) {
    if (stopping) return;
    stopping = true;
    for (const c of children) {
        try {
            c.kill("SIGTERM");
        } catch {}
    }
    setTimeout(() => process.exit(code), 500);
}

for (const p of procs) {
    const child = Bun.spawn(p.cmd, {
        cwd: p.cwd,
        stdout: "pipe",
        stderr: "pipe",
        stdin: "ignore",
        env: { ...process.env, FORCE_COLOR: "1" },
    });
    children.push(child);
    const prefix = `${p.color}[${p.name}]\x1b[0m `;
    pipe(child.stdout as ReadableStream<Uint8Array>, prefix);
    pipe(child.stderr as ReadableStream<Uint8Array>, prefix);
    child.exited.then((code) => {
        console.log(`${prefix}exited with code ${code}`);
        stopAll(code ?? 1);
    });
}

process.on("SIGINT", () => stopAll(0));
process.on("SIGTERM", () => stopAll(0));
