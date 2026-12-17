import { SIZE, type Dir, type Input } from "../shared/types";

const DIRS = new Set<unknown>(["up", "down", "left", "right"]);
const isDir = (d: unknown): d is Dir => DIRS.has(d);
const num = (n: unknown, lo: number, hi: number): number | undefined =>
    typeof n === "number" && Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : undefined;

/**
 * Rebuild a client-sent input from known fields only, so a modified client
 * cannot push strings, NaN or extra properties into shared arena state.
 */
export function cleanInput(e: unknown): Input | undefined {
    if (!e || typeof e !== "object") return;
    const o = e as Record<string, unknown>;
    switch (o.k) {
        case "dir":
            if (!isDir(o.d)) return;
            return { k: "dir", d: o.d, src: o.src === "swipe" ? "swipe" : "key" };
        case "dirUp":
        case "flick":
            return isDir(o.d) ? { k: o.k, d: o.d } : undefined;
        case "act":
        case "act2":
            return { k: o.k };
        case "tap": {
            const x = num(o.x, 0, SIZE);
            const y = num(o.y, 0, SIZE);
            return x === undefined || y === undefined ? undefined : { k: "tap", x, y };
        }
        case "stick": {
            const a = num(o.a, -Math.PI, Math.PI);
            const m = num(o.m, 0, 1);
            return a === undefined || m === undefined ? undefined : { k: "stick", a, m };
        }
    }
}
