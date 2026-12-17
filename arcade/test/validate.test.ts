import { expect, test } from "bun:test";
import { cleanInput } from "../server/validate";

test("keeps valid inputs and strips extra fields", () => {
    expect(cleanInput({ k: "dir", d: "up", src: "swipe", evil: 1 })).toEqual({ k: "dir", d: "up", src: "swipe" });
    expect(cleanInput({ k: "act" })).toEqual({ k: "act" });
    expect(cleanInput({ k: "stick", a: 1, m: 0.5 })).toEqual({ k: "stick", a: 1, m: 0.5 });
});

test("clamps numbers into range", () => {
    expect(cleanInput({ k: "tap", x: -5, y: 5000 })).toEqual({ k: "tap", x: 0, y: 1000 });
    expect(cleanInput({ k: "stick", a: 99, m: 7 })).toEqual({ k: "stick", a: Math.PI, m: 1 });
});

test("rejects malformed inputs", () => {
    for (const e of [
        null,
        "dir",
        { k: "dir", d: "sideways" },
        { k: "stick", a: "x", m: 1 },
        { k: "stick", a: NaN, m: 1 },
        { k: "tap", x: 1 },
        { k: "__proto__" },
    ]) {
        expect(cleanInput(e)).toBeUndefined();
    }
});
