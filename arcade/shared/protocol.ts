import type { Input } from "./types";

export type Phase = "lobby" | "demo" | "countdown" | "playing" | "results";

export interface PlayerInfo {
    id: string;
    name: string;
    color: string;
    /** Total points across all rounds. */
    total: number;
    /** Raw score in the current/last round. */
    score: number;
    connected: boolean;
    /** Playing in the current round. */
    inRound: boolean;
    /** Eliminated / game over in the current round. */
    out: boolean;
    team?: number;
}

export interface PhaseInfo {
    phase: Phase;
    gameId: string | null;
    seed: number;
    round: number;
    /** Server time (ms) when the countdown hits GO. */
    startAt: number;
    /** Server time (ms) when the round is forced to end. */
    endsAt: number;
    /** Players taking part in the scored round. */
    participants: string[];
}

export interface ResultRow {
    id: string;
    name: string;
    color: string;
    score: number;
    points: number;
    total: number;
    place: number;
}

export interface JoinInfo {
    url: string;
    qrSvg: string;
    addresses: string[];
}

export type HostCmd =
    | { cmd: "select"; game: string }
    | { cmd: "demo" }
    | { cmd: "countdown" }
    | { cmd: "end" }
    | { cmd: "lobby" }
    | { cmd: "kick"; id: string }
    | { cmd: "rename"; id: string; name: string }
    | { cmd: "team"; id: string; team: number }
    | { cmd: "reset" }
    | { cmd: "address"; host: string };

export type ClientMsg =
    | { t: "hello"; token?: string; name: string; color: string }
    | { t: "ping"; c: number }
    | { t: "in"; e: Input }
    | { t: "solo"; score: number; over: boolean; v?: unknown }
    | ({ t: "host" } & HostCmd);

export type ServerMsg =
    | { t: "welcome"; id: string; token: string; host: boolean; now: number }
    | { t: "pong"; c: number; now: number }
    | { t: "needName" }
    | ({ t: "phase" } & PhaseInfo)
    | { t: "roster"; players: PlayerInfo[] }
    | ({ t: "join" } & JoinInfo)
    | { t: "arena"; v: unknown; s?: unknown }
    | { t: "tile"; id: string; v: unknown }
    | { t: "results"; rows: ResultRow[] }
    | { t: "kicked" }
    | { t: "error"; msg: string };

/** Placement points: last place gets 1, each place above +1, plus a podium bonus. */
export function placementPoints(scores: { id: string; score: number }[]): Map<string, { place: number; points: number }> {
    const sorted = [...scores].sort((a, b) => b.score - a.score);
    const n = sorted.length;
    const bonus = [5, 3, 1];
    const out = new Map<string, { place: number; points: number }>();
    let place = 0;
    for (let i = 0; i < n; i++) {
        // Ties share the better place.
        if (i === 0 || sorted[i]!.score !== sorted[i - 1]!.score) place = i;
        const points = n - place + (bonus[place] ?? 0);
        out.set(sorted[i]!.id, { place: place + 1, points });
    }
    return out;
}

export const PLAYER_COLORS = [
    "#ff4d4d", "#ff9f1a", "#ffd93d", "#6bdc4b", "#1dd3b0", "#27c4ff",
    "#4d7cff", "#9b5cff", "#e056fd", "#ff6fae", "#ffffff", "#b8e986",
];
