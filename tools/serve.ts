// Serves this folder for presenting, and reloads open pages when a deck, js/ or
// css/ changes. Usage: bun tools/serve.ts   (from anywhere)
//   SLIDES_PORT  port (default 4000)
//   SLIDES_HOST  address to listen on (default 127.0.0.1, this computer only;
//                0.0.0.0 lets other devices on the network connect)
//   NO_OPEN      set to anything to not open a browser
import { readdirSync, realpathSync, statSync, watch } from "node:fs";
import { join, sep } from "node:path";

const RELOAD_PATH = "/.live-reload";
const RELOAD_SCRIPT = `<script>
new WebSocket("ws://" + location.host + "${RELOAD_PATH}").onmessage = () => location.reload();
</script>`;

const isPrivate = (name: string) => name.startsWith(".") || name === "node_modules";

// The file or folder for a request path, or null when it isn't there or isn't
// meant to be served (outside the folder, dotfiles such as .git, node_modules).
export function findPath(root: string, pathname: string): string | null {
    try {
        const parts = decodeURIComponent(pathname).split("/").filter(Boolean);
        if (parts.some((part) => isPrivate(part) || /[\\\0]/.test(part))) return null;
        const path = realpathSync(join(root, ...parts));
        const base = realpathSync(root);
        return path === base || path.startsWith(base + sep) ? path : null;
    } catch {
        return null;
    }
}

async function respond(root: string, request: Request): Promise<Response> {
    const { pathname } = new URL(request.url);
    let path = findPath(root, pathname);
    if (path && statSync(path).isDirectory()) {
        if (!pathname.endsWith("/")) {
            // "./" keeps "//host" from being read as another site.
            return new Response(null, { status: 302, headers: { Location: `./${pathname.split("/").pop()}/` } });
        }
        path = findPath(root, `${pathname}index.html`);
    }
    if (!path) return new Response("Not found", { status: 404 });

    const file = Bun.file(path);
    const headers: Record<string, string> = { "Cache-Control": "no-cache", "Content-Type": file.type };
    if (path.endsWith(".html")) return new Response((await file.text()) + RELOAD_SCRIPT, { headers });

    // Browsers need byte ranges to seek in videos.
    const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get("range") ?? "");
    if (!range || (!range[1] && !range[2])) {
        return new Response(file, { headers: { ...headers, "Accept-Ranges": "bytes" } });
    }
    const start = range[1] ? Number(range[1]) : Math.max(0, file.size - Number(range[2]));
    const end = range[1] && range[2] ? Math.min(Number(range[2]), file.size - 1) : file.size - 1;
    if (start > end) {
        return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${file.size}` } });
    }
    return new Response(file.slice(start, end + 1), {
        status: 206,
        headers: { ...headers, "Accept-Ranges": "bytes", "Content-Range": `bytes ${start}-${end}/${file.size}` },
    });
}

export function serve({ root, port = 4000, hostname = "127.0.0.1" }: { root: string; port?: number; hostname?: string }) {
    const server = Bun.serve({
        port,
        hostname,
        fetch(request, server) {
            if (new URL(request.url).pathname === RELOAD_PATH) {
                return server.upgrade(request) ? undefined : new Response("WebSocket only", { status: 400 });
            }
            return respond(root, request);
        },
        websocket: {
            open: (socket) => socket.subscribe("reload"),
            message() {},
        },
    });

    let timer: ReturnType<typeof setTimeout>;
    const changed = () => {
        clearTimeout(timer);
        timer = setTimeout(() => server.publish("reload", "reload"), 100);
    };
    // One watch per folder: a recursive one would include .git and node_modules.
    const folders = readdirSync(root, { withFileTypes: true }).filter((entry) => entry.isDirectory() && !isPrivate(entry.name));
    const watchers = folders.map((entry) =>
        watch(join(root, entry.name), (_event, name) => {
            if (!name || /\.(html|css|js)$/.test(name)) changed();
        }),
    );

    return {
        url: `http://localhost:${server.port}/`,
        stop() {
            clearTimeout(timer);
            for (const watcher of watchers) watcher.close();
            server.stop(true);
        },
    };
}

export function serveSlides(): void {
    const port = Number(process.env.SLIDES_PORT || 4000);
    let url: string;
    try {
        url = serve({ root: join(import.meta.dir, ".."), port, hostname: process.env.SLIDES_HOST || "127.0.0.1" }).url;
    } catch (error) {
        console.error(`Can't serve the slides on port ${port}: ${(error as Error).message}`);
        process.exit(1);
    }
    console.log(`Slides: ${url}`);
    if (process.env.NO_OPEN) return;
    const opener = { darwin: ["open"], win32: ["cmd", "/c", "start", ""] }[process.platform as string] ?? ["xdg-open"];
    try {
        Bun.spawn([...opener, url], { stdio: ["ignore", "ignore", "ignore"] }).unref();
    } catch {
        console.log("Open that address in a browser.");
    }
}

if (import.meta.main) serveSlides();
