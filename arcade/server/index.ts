import hostPage from "../client/host.html";
import playPage from "../client/play.html";
import type { ServerMsg } from "../shared/protocol";
import { candidates, joinUrl, pickAddress, qrSvg, qrTerminal } from "./address";
import { Room, setAddressHandler, type SocketData } from "./room";

const PORT = Number(process.env.PORT ?? 3000);
const DEV = process.argv.includes("--hot") || process.env.ARCADE_DEV === "1";

let override = process.env.ARCADE_HOST;
let urlOverride = process.env.ARCADE_URL;
let currentUrl = "";

const LOOPBACK = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);
const LOCAL_NAMES = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** Host sockets must come from our own /host page (blocks other sites and DNS rebinding). */
function localOriginOk(req: Request): boolean {
    const host = req.headers.get("host") ?? "";
    const origin = req.headers.get("origin");
    try {
        const h = new URL(`http://${host}`);
        if (!LOCAL_NAMES.has(h.hostname)) return false;
        if (!origin) return false;
        const o = new URL(origin);
        return LOCAL_NAMES.has(o.hostname) && o.port === String(PORT === 80 ? "" : PORT);
    } catch {
        return false;
    }
}

/** Devices report boot info and JavaScript errors here so problems on phones show up in this terminal. */
async function clientLog(req: Request, ip: string): Promise<Response> {
    const body = (await req.text()).slice(0, 2000).replace(/[\x00-\x1f\x7f]+/g, " ");
    console.log(`\x1b[33m[device ${ip.replace(/^::ffff:/, "")}]\x1b[0m ${body}`);
    return new Response("ok");
}

const server = Bun.serve<SocketData, {}>({
    port: PORT,
    hostname: "0.0.0.0",
    development: DEV,
    routes: {
        "/": playPage,
        "/host": hostPage,
    },
    fetch(req, srv) {
        const url = new URL(req.url);
        if (url.pathname === "/ws") {
            const ip = srv.requestIP(req)?.address ?? "";
            const wantHost = url.searchParams.get("role") === "host";
            if (wantHost && (!LOOPBACK.has(ip) || !localOriginOk(req))) {
                return new Response("The host screen only works on the laptop running the server.", { status: 403 });
            }
            if (srv.upgrade(req, { data: { host: wantHost } })) return undefined;
            return new Response("WebSocket upgrade failed", { status: 400 });
        }
        if (url.pathname === "/log" && req.method === "POST") return clientLog(req, srv.requestIP(req)?.address ?? "?");
        return new Response("Not found", { status: 404 });
    },
    websocket: {
        perMessageDeflate: true,
        idleTimeout: 60,
        open: (ws) => room.open(ws),
        close: (ws) => room.close(ws),
        message: (ws, msg) => room.message(ws, msg),
    },
});

const room = new Room({
    publish: (topic, msg) => {
        server.publish(topic, msg);
    },
});

async function refreshAddress(force = false) {
    const host = pickAddress(override);
    const url = urlOverride ?? joinUrl(host, PORT);
    if (url === currentUrl && !force) return;
    currentUrl = url;
    const msg: ServerMsg = {
        t: "join",
        url,
        qrSvg: await qrSvg(url),
        addresses: candidates().map((c) => c.address),
    };
    room.setJoinInfo(JSON.stringify(msg));
    console.log(`\n  Players join at:  \x1b[1m${url}\x1b[0m`);
    console.log(await qrTerminal(url));
    console.log(`  Host screen (this laptop only):  http://localhost:${PORT}/host\n`);
}

setAddressHandler((host) => {
    // Only accept addresses this machine actually has.
    if (host && !candidates().some((c) => c.address === host)) return;
    override = host || undefined;
    urlOverride = undefined;
    refreshAddress(true);
});

await refreshAddress(true);
setInterval(() => refreshAddress(), 5000);
