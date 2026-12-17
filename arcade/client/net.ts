import type { ClientMsg, ServerMsg } from "../shared/protocol";

type Handler = (msg: ServerMsg) => void;

/** WebSocket with automatic reconnect and server clock sync. */
export class Net {
    ws: WebSocket | null = null;
    /** serverTime ≈ Date.now() + offset */
    offset = 0;
    connected = false;
    private samples: { rtt: number; off: number }[] = [];
    private handlers: Handler[] = [];
    private statusHandlers: ((up: boolean) => void)[] = [];
    private retry = 500;
    private pingTimer: ReturnType<typeof setInterval> | null = null;

    constructor(private role: "player" | "host") {
        this.connect();
        document.addEventListener("visibilitychange", () => {
            if (document.visibilityState === "visible" && !this.connected) this.connect();
        });
    }

    on(h: Handler) {
        this.handlers.push(h);
    }

    onStatus(h: (up: boolean) => void) {
        this.statusHandlers.push(h);
    }

    serverNow(): number {
        return Date.now() + this.offset;
    }

    /** Convert a server timestamp to local Date.now() time. */
    toLocal(serverTime: number): number {
        return serverTime - this.offset;
    }

    send(msg: ClientMsg) {
        if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg));
    }

    private connect() {
        if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) return;
        const proto = location.protocol === "https:" ? "wss" : "ws";
        const url = `${proto}://${location.host}/ws${this.role === "host" ? "?role=host" : ""}`;
        const ws = new WebSocket(url);
        this.ws = ws;
        ws.onopen = () => {
            this.connected = true;
            this.retry = 500;
            this.samples = [];
            this.statusHandlers.forEach((h) => h(true));
            for (let i = 0; i < 5; i++) setTimeout(() => this.ping(), i * 150);
            if (this.pingTimer) clearInterval(this.pingTimer);
            this.pingTimer = setInterval(() => this.ping(), 10000);
        };
        ws.onmessage = (e) => {
            let msg: ServerMsg;
            try {
                msg = JSON.parse(e.data);
            } catch {
                return;
            }
            if (msg.t === "pong") {
                const now = Date.now();
                const rtt = now - msg.c;
                this.samples.push({ rtt, off: msg.now - (msg.c + rtt / 2) });
                if (this.samples.length > 12) this.samples.shift();
                // Use the sample with the lowest round trip: it's the most accurate.
                const best = this.samples.reduce((a, b) => (b.rtt < a.rtt ? b : a));
                this.offset = best.off;
                return;
            }
            if (msg.t === "welcome") this.offset = msg.now - Date.now();
            this.handlers.forEach((h) => h(msg));
        };
        ws.onclose = (e) => {
            this.connected = false;
            this.statusHandlers.forEach((h) => h(false));
            if (this.pingTimer) clearInterval(this.pingTimer);
            if (e.code === 4001) return; // kicked
            setTimeout(() => this.connect(), this.retry);
            this.retry = Math.min(this.retry * 1.6, 4000);
        };
        ws.onerror = () => ws.close();
    }

    private ping() {
        this.send({ t: "ping", c: Date.now() });
    }
}
