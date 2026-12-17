import { cleanInput } from "./validate";
import type { ServerWebSocket } from "bun";
import { games, getGame } from "../shared/games/index";
import {
    placementPoints,
    type ClientMsg,
    type HostCmd,
    type Phase,
    type PhaseInfo,
    type PlayerInfo,
    type ResultRow,
    type ServerMsg,
} from "../shared/protocol";
import { randomSeed } from "../shared/rng";
import type { ArenaGame, ArenaPlayer } from "../shared/types";

export interface SocketData {
    host: boolean;
    id?: string;
}

type WS = ServerWebSocket<SocketData>;

interface Player {
    id: string;
    token: string;
    name: string;
    color: string;
    total: number;
    score: number;
    connected: boolean;
    inRound: boolean;
    out: boolean;
    team?: number;
    ws?: WS;
    lastSolo: number;
}

const TICK_MS = 50;
const MAX_PLAYERS = 60;
/** Largest client message accepted; solo tile views are a few KB. */
const MAX_MSG_BYTES = 32 * 1024;
const COUNTDOWN_MS = 3600;

export interface Publisher {
    publish(topic: "all" | "host", msg: string): void;
}

export class Room {
    players = new Map<string, Player>();
    phase: Phase = "lobby";
    gameId: string | null = null;
    seed = 0;
    round = 0;
    startAt = 0;
    endsAt = 0;
    participants: string[] = [];
    results: ResultRow[] = [];
    joinMsg = "";

    private arena: { game: ArenaGame; state: unknown; staticVer: number; staticData: unknown } | null = null;
    private nextId = 1;
    private rosterDirty = false;
    private timers: ReturnType<typeof setTimeout>[] = [];

    constructor(private pub: Publisher) {
        setInterval(() => this.tick(), TICK_MS);
        setInterval(() => this.flushRoster(), 250);
    }

    // ---------------------------------------------------------------- sockets

    open(ws: WS) {
        ws.subscribe("all");
        if (ws.data.host) {
            ws.subscribe("host");
            this.send(ws, { t: "welcome", id: "host", token: "", host: true, now: Date.now() });
            this.sendSnapshot(ws);
        } else {
            this.send(ws, { t: "needName" });
        }
    }

    close(ws: WS) {
        const p = ws.data.id ? this.players.get(ws.data.id) : undefined;
        if (p && p.ws === ws) {
            p.ws = undefined;
            p.connected = false;
            this.rosterDirty = true;
            this.checkSoloEnd();
            // Forget people who left without ever scoring (closed the tab, test bots).
            setTimeout(() => {
                if (!p.connected && p.total === 0 && !this.participants.includes(p.id) && this.players.get(p.id) === p) {
                    if (this.arena) this.arena.game.leave(this.arena.state, p.id);
                    this.players.delete(p.id);
                    this.rosterDirty = true;
                }
            }, 60_000);
        }
    }

    message(ws: WS, raw: string | Buffer) {
        if (raw.length > MAX_MSG_BYTES) return;
        let msg: ClientMsg;
        try {
            msg = JSON.parse(String(raw));
        } catch {
            return;
        }
        switch (msg.t) {
            case "ping":
                this.send(ws, { t: "pong", c: msg.c, now: Date.now() });
                break;
            case "hello":
                this.hello(ws, msg.token, msg.name, msg.color);
                break;
            case "in": {
                const p = this.player(ws);
                const e = cleanInput(msg.e);
                if (!p || !this.arena || !e) return;
                if (this.phase === "demo" || (this.phase === "playing" && p.inRound)) {
                    try {
                        this.arena.game.input(this.arena.state, p.id, e);
                    } catch (err) {
                        console.error(`input error from ${p.name}:`, err);
                    }
                }
                break;
            }
            case "solo":
                this.solo(ws, msg.score, msg.over, msg.v);
                break;
            case "host":
                if (ws.data.host) this.hostCmd(msg);
                break;
        }
    }

    private player(ws: WS): Player | undefined {
        return ws.data.id ? this.players.get(ws.data.id) : undefined;
    }

    private hello(ws: WS, token: string | undefined, name: string, color: string) {
        if (ws.data.host) return;
        name = String(name ?? "").replace(/\s+/g, " ").trim().slice(0, 14) || "Player";
        color = /^#[0-9a-f]{6}$/i.test(color) ? color : "#ffffff";
        // A socket that already said hello keeps its player; repeat hellos only rename.
        let p = ws.data.id ? this.players.get(ws.data.id) : undefined;
        if (!p && token) p = [...this.players.values()].find((x) => x.token === token);
        const isNew = !p;
        if (!p && this.players.size >= MAX_PLAYERS) {
            console.log(`refused ${name}: room full (${MAX_PLAYERS} players)`);
            try {
                ws.close(4002, "full");
            } catch {}
            return;
        }
        if (p) {
            if (p.ws && p.ws !== ws) {
                try {
                    p.ws.close(4000, "replaced");
                } catch {}
            }
        } else {
            const id = `p${this.nextId++}`;
            p = {
                id,
                token: crypto.randomUUID(),
                name,
                color,
                total: 0,
                score: 0,
                connected: true,
                inRound: false,
                out: false,
                lastSolo: 0,
            };
            this.players.set(id, p);
            if (this.arena && this.phase === "demo") this.arena.game.join(this.arena.state, this.arenaPlayer(p));
        }
        console.log(`${isNew ? "joined" : "rejoined"}: ${name} (${p.id}) from ${ws.remoteAddress.replace(/^::ffff:/, "")}`);
        p.name = name;
        p.color = color;
        p.ws = ws;
        p.connected = true;
        ws.data.id = p.id;
        this.send(ws, { t: "welcome", id: p.id, token: p.token, host: false, now: Date.now() });
        this.sendSnapshot(ws);
        this.rosterDirty = true;
    }

    /** Everything a fresh connection needs to catch up. */
    private sendSnapshot(ws: WS) {
        if (this.joinMsg) ws.send(this.joinMsg);
        this.send(ws, { t: "phase", ...this.phaseInfo() });
        this.send(ws, { t: "roster", players: this.roster() });
        if (this.phase === "results") this.send(ws, { t: "results", rows: this.results });
        if (this.arena) {
            const v = this.arena.game.view(this.arena.state) as { static?: unknown };
            const { static: _s, ...rest } = v;
            this.send(ws, { t: "arena", v: rest, s: this.arena.staticData });
        }
    }

    // ---------------------------------------------------------------- solo games

    private solo(ws: WS, score: number, over: boolean, v: unknown) {
        const p = this.player(ws);
        if (!p) return;
        const now = Date.now();
        if (v !== undefined && now - p.lastSolo > 60) {
            p.lastSolo = now;
            this.pub.publish("host", JSON.stringify({ t: "tile", id: p.id, v }));
        }
        if (this.phase !== "playing" || !p.inRound || p.out) return;
        if (typeof score === "number" && Number.isFinite(score) && score >= p.score) {
            p.score = Math.min(Math.floor(score), 1e9);
        }
        if (over) {
            p.out = true;
            this.checkSoloEnd();
        }
        this.rosterDirty = true;
    }

    private checkSoloEnd() {
        if (this.phase !== "playing") return;
        const g = this.gameId ? getGame(this.gameId) : undefined;
        if (!g || g.kind !== "solo") return;
        const stillPlaying = this.participants.some((id) => {
            const p = this.players.get(id);
            return p && p.connected && !p.out;
        });
        if (!stillPlaying) this.endRound();
    }

    // ---------------------------------------------------------------- host commands

    private hostCmd(c: HostCmd) {
        switch (c.cmd) {
            case "select":
                if (getGame(c.game) && this.phase !== "countdown" && this.phase !== "playing") this.startDemo(c.game);
                break;
            case "demo":
                if (this.gameId) this.startDemo(this.gameId);
                break;
            case "countdown":
                if (this.gameId && (this.phase === "demo" || this.phase === "results")) this.startCountdown();
                break;
            case "end":
                if (this.phase === "playing" || this.phase === "countdown") this.endRound();
                break;
            case "lobby":
                this.toLobby();
                break;
            case "kick": {
                const p = this.players.get(c.id);
                if (!p) return;
                if (p.ws) {
                    this.send(p.ws, { t: "kicked" });
                    try {
                        p.ws.close(4001, "kicked");
                    } catch {}
                }
                if (this.arena) this.arena.game.leave(this.arena.state, p.id);
                this.players.delete(p.id);
                this.participants = this.participants.filter((x) => x !== p.id);
                this.rosterDirty = true;
                this.checkSoloEnd();
                break;
            }
            case "rename": {
                const p = this.players.get(c.id);
                if (p) {
                    p.name = String(c.name).trim().slice(0, 14) || p.name;
                    this.rosterDirty = true;
                }
                break;
            }
            case "team": {
                const p = this.players.get(c.id);
                if (p) {
                    p.team = c.team ? 1 : 0;
                    this.rosterDirty = true;
                }
                break;
            }
            case "reset":
                for (const p of this.players.values()) {
                    p.total = 0;
                    p.score = 0;
                }
                this.round = 0;
                this.results = [];
                this.rosterDirty = true;
                break;
            case "address":
                onAddressChange?.(c.host);
                break;
        }
    }

    private clearTimers() {
        for (const t of this.timers) clearTimeout(t);
        this.timers = [];
    }

    private toLobby() {
        this.clearTimers();
        this.phase = "lobby";
        this.gameId = null;
        this.arena = null;
        for (const p of this.players.values()) {
            p.inRound = false;
            p.out = false;
        }
        this.participants = [];
        this.broadcastPhase();
    }

    private assignTeams() {
        const ps = [...this.players.values()].filter((p) => p.connected);
        // Keep host-assigned teams, balance the rest.
        const count = [0, 0];
        for (const p of ps) if (p.team !== undefined) count[p.team]!++;
        for (const p of ps) {
            if (p.team === undefined) {
                p.team = count[0]! <= count[1]! ? 0 : 1;
                count[p.team]!++;
            }
        }
    }

    private arenaPlayer(p: Player): ArenaPlayer {
        return { id: p.id, name: p.name, color: p.color, team: p.team };
    }

    private startDemo(gameId: string) {
        this.clearTimers();
        const g = getGame(gameId)!;
        this.gameId = gameId;
        this.phase = "demo";
        this.seed = randomSeed();
        this.participants = [];
        for (const p of this.players.values()) {
            p.inRound = false;
            p.out = false;
            p.score = 0;
        }
        if (g.kind === "arena" && g.teams) this.assignTeams();
        this.setArena(g.kind === "arena" ? g : null, true);
        this.broadcastPhase();
        this.rosterDirty = true;
    }

    private setArena(g: ArenaGame | null, demo: boolean) {
        if (!g) {
            this.arena = null;
            return;
        }
        const ids = demo ? [...this.players.values()].filter((p) => p.connected).map((p) => p.id) : this.participants;
        const ps = ids.map((id) => this.arenaPlayer(this.players.get(id)!));
        this.arena = { game: g, state: g.init(this.seed, ps, demo), staticVer: -1, staticData: undefined };
    }

    private startCountdown() {
        this.clearTimers();
        const g = getGame(this.gameId!)!;
        this.round++;
        this.seed = randomSeed();
        this.participants = [...this.players.values()].filter((p) => p.connected).map((p) => p.id);
        for (const p of this.players.values()) {
            p.inRound = this.participants.includes(p.id);
            p.out = false;
            p.score = 0;
        }
        if (g.kind === "arena" && g.teams) this.assignTeams();
        this.setArena(g.kind === "arena" ? g : null, false);
        this.phase = "countdown";
        this.startAt = Date.now() + COUNTDOWN_MS;
        this.endsAt = this.startAt + g.timeLimitSec * 1000;
        this.broadcastPhase();
        this.rosterDirty = true;
        this.timers.push(
            setTimeout(() => {
                this.phase = "playing";
                this.broadcastPhase();
            }, COUNTDOWN_MS),
        );
        this.timers.push(setTimeout(() => this.endRound(), this.endsAt - Date.now()));
    }

    private endRound() {
        if (this.phase !== "playing" && this.phase !== "countdown") return;
        this.clearTimers();
        if (this.arena) this.syncArenaScores();
        const rows = this.participants
            .map((id) => this.players.get(id))
            .filter((p): p is Player => !!p)
            .map((p) => ({ id: p.id, score: p.score }));
        const pts = placementPoints(rows);
        this.results = rows
            .map((r) => {
                const p = this.players.get(r.id)!;
                const { place, points } = pts.get(r.id)!;
                p.total += points;
                return { id: p.id, name: p.name, color: p.color, score: r.score, points, total: p.total, place };
            })
            .sort((a, b) => a.place - b.place);
        this.phase = "results";
        this.arena = null;
        this.broadcastPhase();
        this.pub.publish("all", JSON.stringify({ t: "results", rows: this.results } satisfies ServerMsg));
        this.rosterDirty = true;
    }

    // ---------------------------------------------------------------- arena loop

    private syncArenaScores() {
        const a = this.arena!;
        const scores = a.game.scores(a.state);
        for (const id of this.participants) {
            const p = this.players.get(id);
            if (!p) continue;
            const s = Math.floor(scores[id] ?? 0);
            const out = !a.game.alive(a.state, id);
            if (s !== p.score || out !== p.out) {
                p.score = s;
                p.out = out;
                this.rosterDirty = true;
            }
        }
    }

    private tick() {
        try {
            this.tickInner();
        } catch (err) {
            // Keep the loop alive; a bad frame should not freeze the round for everyone.
            console.error("arena tick error:", err);
        }
    }

    private tickInner() {
        const a = this.arena;
        if (!a) return;
        if (this.phase === "demo" || this.phase === "playing") a.game.step(a.state, TICK_MS);
        const view = a.game.view(a.state) as { static?: { ver: number; data: unknown } };
        const { static: st, ...rest } = view;
        let s: unknown;
        if (st && st.ver !== a.staticVer) {
            a.staticVer = st.ver;
            a.staticData = st.data;
            s = st.data;
        }
        const fx = a.game.fx(a.state);
        this.pub.publish("all", JSON.stringify({ t: "arena", v: fx.length ? { ...rest, fx } : rest, s }));

        if (this.phase === "playing") {
            this.syncArenaScores();
            const anyAlive = this.participants.some((id) => a.game.alive(a.state, id));
            if (a.game.over(a.state) || !anyAlive) this.endRound();
        }
    }

    // ---------------------------------------------------------------- broadcast helpers

    private send(ws: WS, msg: ServerMsg) {
        ws.send(JSON.stringify(msg));
    }

    phaseInfo(): PhaseInfo {
        return {
            phase: this.phase,
            gameId: this.gameId,
            seed: this.seed,
            round: this.round,
            startAt: this.startAt,
            endsAt: this.endsAt,
            participants: this.participants,
        };
    }

    private broadcastPhase() {
        this.pub.publish("all", JSON.stringify({ t: "phase", ...this.phaseInfo() } satisfies ServerMsg));
    }

    roster(): PlayerInfo[] {
        return [...this.players.values()].map((p) => ({
            id: p.id,
            name: p.name,
            color: p.color,
            total: p.total,
            score: p.score,
            connected: p.connected,
            inRound: p.inRound,
            out: p.out,
            team: p.team,
        }));
    }

    private flushRoster() {
        if (!this.rosterDirty) return;
        this.rosterDirty = false;
        this.pub.publish("all", JSON.stringify({ t: "roster", players: this.roster() } satisfies ServerMsg));
    }

    setJoinInfo(msg: string) {
        this.joinMsg = msg;
        this.pub.publish("all", msg);
    }

    get gameList() {
        return games.map((g) => g.id);
    }
}

let onAddressChange: ((host: string) => void) | undefined;
export function setAddressHandler(fn: (host: string) => void) {
    onAddressChange = fn;
}
