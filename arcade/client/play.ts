import { play, setMuted, shellSounds, unlockAudio, muted } from "../shared/audio";
import { clear, text, scanlines } from "../shared/draw";
import { getGame } from "../shared/games/index";
import { PLAYER_COLORS, type PhaseInfo, type PlayerInfo, type ResultRow, type ServerMsg } from "../shared/protocol";
import type { ArenaGame, Fx, Game, Input, SoloGame } from "../shared/types";
import { InputLayer } from "./input";
import { Net } from "./net";
import { fitSquare } from "./viewport";

(window as any).__arcadeStarted = true;

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

const joinScreen = $("join");
const gameScreen = $("game");
const canvas = $<HTMLCanvasElement>("cv");
const ctx = canvas.getContext("2d")!;
const overlay = $("overlay");
const banner = $("banner");

fitSquare($("stage"), $("square"), canvas, ctx);

// ------------------------------------------------------------------ state

let me = "";
let phase: PhaseInfo = { phase: "lobby", gameId: null, seed: 0, round: 0, startAt: 0, endsAt: 0, participants: [] };
let roster: PlayerInfo[] = [];
let results: ResultRow[] = [];
let game: Game | undefined;
let kicked = false;

// Solo game running on this device
let solo: unknown = null;
let soloKey = "";
let soloOverAt = 0;
let lastReport = 0;
let lastReportScore = -1;
let lastReportOver = false;

// Arena view from the server
let arenaView: any = null;
let arenaStatic: unknown = undefined;

let lastCount = "";

const store = {
    get name() {
        return localStorage.getItem("arcade.name") ?? "";
    },
    get color() {
        return localStorage.getItem("arcade.color") ?? PLAYER_COLORS[Math.floor(Math.random() * PLAYER_COLORS.length)]!;
    },
    get token() {
        return localStorage.getItem("arcade.token") ?? undefined;
    },
    set(name: string, color: string) {
        localStorage.setItem("arcade.name", name);
        localStorage.setItem("arcade.color", color);
    },
};

// ------------------------------------------------------------------ join form

let chosenColor = store.color;
const colorsEl = $("colors");
for (const c of PLAYER_COLORS) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "swatch";
    b.style.background = c;
    b.dataset.color = c;
    b.onclick = () => {
        chosenColor = c;
        markColor();
    };
    colorsEl.append(b);
}
function markColor() {
    for (const b of colorsEl.querySelectorAll<HTMLButtonElement>(".swatch")) b.classList.toggle("on", b.dataset.color === chosenColor);
}
markColor();
const nameInput = $<HTMLInputElement>("name");
nameInput.value = store.name;

$("joinForm").addEventListener("submit", (e) => {
    e.preventDefault();
    unlockAudio();
    const name = nameInput.value.trim();
    if (!name) return;
    store.set(name, chosenColor);
    hello();
    requestWakeLock();
});

function showJoin() {
    joinScreen.hidden = false;
    gameScreen.hidden = true;
    input.enabled = false;
}

function showGame() {
    joinScreen.hidden = true;
    gameScreen.hidden = false;
    input.enabled = true;
}

// ------------------------------------------------------------------ network

const net = new Net("player");
const input = new InputLayer(canvas);
input.enabled = false;

function hello() {
    net.send({ t: "hello", token: store.token, name: store.name, color: store.color });
}

net.onStatus((up) => {
    if (!up && !kicked) setStatus("Reconnecting…");
});

net.on((msg: ServerMsg) => {
    switch (msg.t) {
        case "needName":
            if (store.name) hello();
            else showJoin();
            break;
        case "welcome":
            me = msg.id;
            localStorage.setItem("arcade.token", msg.token);
            showGame();
            updateWho();
            break;
        case "phase":
            onPhase(msg);
            break;
        case "roster":
            roster = msg.players;
            updateWho();
            break;
        case "results":
            results = msg.rows;
            break;
        case "arena":
            if (msg.s !== undefined) arenaStatic = msg.s;
            arenaView = msg.v;
            if (arenaView?.fx && game) playFx(arenaView.fx as Fx[]);
            break;
        case "kicked":
            kicked = true;
            localStorage.removeItem("arcade.token");
            showJoin();
            $("joinMsg").textContent = "You were removed by the host.";
            break;
    }
});

function participating() {
    return phase.participants.includes(me);
}

function onPhase(p: PhaseInfo) {
    const prev = phase;
    phase = p;
    game = p.gameId ? getGame(p.gameId) : undefined;
    if (p.phase === "lobby" || !game) {
        solo = null;
        soloKey = "";
        arenaView = null;
    }
    if (game?.kind !== "arena") {
        arenaView = null;
        arenaStatic = undefined;
    } else if (prev.gameId !== p.gameId || prev.phase === "lobby") {
        arenaStatic = undefined;
    }
    if (game?.kind === "solo") {
        const key = `${p.phase === "demo" ? "demo" : "round"}:${p.round}:${p.seed}`;
        const scored = p.phase === "countdown" || p.phase === "playing";
        if ((p.phase === "demo" || (scored && participating())) && key !== soloKey) {
            soloKey = key;
            solo = game.init(p.seed);
            soloOverAt = 0;
            lastReportScore = -1;
            lastReportOver = false;
        }
        if (p.phase === "results") soloKey = "";
    }
    if (p.phase === "results") play(shellSounds, "fanfare");
    $("help").textContent = game && (p.phase === "demo" || p.phase === "countdown") ? game.help : "";
}

// ------------------------------------------------------------------ input

addEventListener("pointerdown", () => unlockAudio(), { capture: true });
addEventListener("keydown", () => unlockAudio(), { capture: true });

function soloActive(now: number) {
    if (!solo || !game || game.kind !== "solo") return false;
    if (phase.phase === "demo") return true;
    if (phase.phase === "playing" || phase.phase === "countdown") return participating() && now >= net.toLocal(phase.startAt);
    return false;
}

input.onInput((e: Input) => {
    if (!game) return;
    const now = Date.now();
    if (game.kind === "solo") {
        if (soloActive(now) && !(game as SoloGame).over(solo)) (game as SoloGame).input(solo, e);
    } else if (phase.phase === "demo" || (phase.phase === "playing" && participating())) {
        net.send({ t: "in", e });
    }
});

// ------------------------------------------------------------------ UI

$("soundBtn").onclick = () => {
    setMuted(!muted);
    $("soundBtn").textContent = muted ? "🔇" : "🔊";
};
$("fsBtn").onclick = () => {
    if (document.fullscreenElement) document.exitFullscreen();
    else document.documentElement.requestFullscreen?.().catch(() => {});
};

let wakeLock: any = null;
async function requestWakeLock() {
    try {
        wakeLock = await (navigator as any).wakeLock?.request("screen");
    } catch {}
}
document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && store.name) requestWakeLock();
});
requestWakeLock();

function updateWho() {
    const self = roster.find((p) => p.id === me);
    const who = $("who");
    who.innerHTML = "";
    const dot = document.createElement("span");
    dot.className = "dot";
    dot.style.background = self?.color ?? store.color;
    who.append(dot, document.createTextNode(` ${self?.name ?? store.name}`));
    const total = document.createElement("small");
    total.textContent = `  ${self?.total ?? 0} pts`;
    who.append(total);

    const sorted = [...roster].sort((a, b) => b.total - a.total || b.score - a.score);
    const rank = sorted.findIndex((p) => p.id === me) + 1;
    $("rank").textContent = rank ? `${rank}/${sorted.length}` : "–";
    const mini = $("mini");
    mini.innerHTML = "";
    const live = phase.phase === "playing" || phase.phase === "countdown";
    const list = live ? [...roster].filter((p) => p.inRound).sort((a, b) => b.score - a.score) : sorted;
    for (const p of list.slice(0, 5)) {
        const li = document.createElement("li");
        if (p.id === me) li.className = "me";
        li.innerHTML = `<span class="dot" style="background:${p.color}"></span><span class="nm"></span><b>${live ? p.score : p.total}</b>`;
        li.querySelector(".nm")!.textContent = p.name + (live && p.out ? " ✖" : "");
        mini.append(li);
    }
}

function setStatus(s: string) {
    $("status").textContent = s;
}

function playFx(fx: Fx[]) {
    if (!game) return;
    for (const f of fx) if (!f.p || f.p === me) play(game.sounds, f.s);
}

function setOverlay(html: string) {
    if (overlay.innerHTML !== html) overlay.innerHTML = html;
    overlay.hidden = !html;
}

function resultsHtml() {
    const mine = results.find((r) => r.id === me);
    const rows = results
        .slice(0, 8)
        .map((r) => `<tr class="${r.id === me ? "me" : ""}"><td>${r.place}</td><td><span class="dot" style="background:${r.color}"></span>${esc(r.name)}</td><td>${r.score}</td><td>+${r.points}</td></tr>`)
        .join("");
    return `<div class="panel"><h2>RESULTS</h2>${mine ? `<p class="big">You placed #${mine.place} · +${mine.points} pts</p>` : ""}<table>${rows}</table></div>`;
}

function esc(s: string) {
    return s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
}

// ------------------------------------------------------------------ main loop

let last = performance.now();
let reportedError = "";
function frame(nowPerf: number) {
    requestAnimationFrame(frame);
    try {
        frameInner(nowPerf);
    } catch (err: any) {
        const msg = `FRAME ${game?.id ?? "-"} ${phase.phase}: ${err?.stack ?? err}`;
        if (msg !== reportedError) {
            reportedError = msg;
            console.error(err);
            fetch("/log", { method: "POST", body: msg }).catch(() => {});
            const box = document.getElementById("bootError") ?? document.body.appendChild(Object.assign(document.createElement("pre"), { id: "bootError" }));
            box.setAttribute("style", "position:fixed;left:0;right:0;bottom:0;z-index:99;margin:0;padding:8px;background:#b00020;color:#fff;font:12px monospace;white-space:pre-wrap;max-height:40%;overflow:auto");
            box.textContent = msg;
        }
    }
}

function frameInner(nowPerf: number) {
    const dt = Math.min(50, nowPerf - last);
    last = nowPerf;
    const now = Date.now();
    const t = nowPerf;

    // Solo simulation
    if (game?.kind === "solo" && solo) {
        const g = game as SoloGame;
        if (soloActive(now) && !g.over(solo)) g.step(solo, dt);
        playFx(g.fx(solo));
        const over = g.over(solo);
        if (over && !soloOverAt) soloOverAt = now;
        if (phase.phase === "demo" && over && now - soloOverAt > 1800) {
            solo = g.init(phase.seed + Math.floor(Math.random() * 1000));
            soloOverAt = 0;
        }
        // Report to the server (score + view for the host's tile).
        const score = g.score(solo);
        // ~12 views/s keeps the host's tile of this player smooth enough to watch.
        if (now - lastReport > 80 || score !== lastReportScore || over !== lastReportOver) {
            if (now - lastReport > 50) {
                lastReport = now;
                lastReportScore = score;
                lastReportOver = over;
                net.send({ t: "solo", score, over, v: g.view(solo) });
            }
        }
        $("score").textContent = String(score);
    } else if (game?.kind === "arena" && arenaView) {
        const self = roster.find((p) => p.id === me);
        $("score").textContent = String(self?.score ?? 0);
    }

    // Draw
    if (game?.kind === "solo" && solo) {
        game.render(ctx, (game as SoloGame).view(solo), { t, me, tile: false });
    } else if (game?.kind === "arena" && arenaView) {
        (game as ArenaGame).render(ctx, { ...arenaView, staticData: arenaStatic }, { t, me, tile: false });
    } else {
        attract(t);
    }

    // Timer
    const remain = phase.phase === "playing" ? Math.max(0, net.toLocal(phase.endsAt) - now) : 0;
    $("timer").textContent = phase.phase === "playing" ? `${Math.floor(remain / 60000)}:${String(Math.floor(remain / 1000) % 60).padStart(2, "0")}` : "–";

    // Overlays
    banner.textContent = phase.phase === "demo" ? "PRACTICE" : "";
    banner.hidden = phase.phase !== "demo";
    let status = "";
    if (!net.connected) status = "Reconnecting…";
    else if (phase.phase === "lobby") status = "Waiting for the host to pick a game…";
    else if (phase.phase === "demo") status = "Practice! Get the feel of it.";
    else if (phase.phase === "playing" && !participating()) status = "Round in progress — you'll play in the next one.";
    else if (phase.phase === "playing") status = "GO GO GO!";
    else if (phase.phase === "results") status = "Round over!";
    if ($("status").textContent !== status) setStatus(status);

    if (phase.phase === "countdown" || (phase.phase === "playing" && now - net.toLocal(phase.startAt) < 700)) {
        const left = net.toLocal(phase.startAt) - now;
        const label = left > 2000 ? "3" : left > 1000 ? "2" : left > 0 ? "1" : "GO!";
        if (label !== lastCount) {
            lastCount = label;
            play(shellSounds, label === "GO!" ? "go" : "tick");
        }
        setOverlay(`<div class="count${label === "GO!" ? " go" : ""}">${label}</div>`);
    } else if (phase.phase === "results") {
        lastCount = "";
        setOverlay(resultsHtml());
    } else if (phase.phase === "playing" && game?.kind === "solo" && solo && participating() && (game as SoloGame).over(solo)) {
        setOverlay(`<div class="panel"><h2>GAME OVER</h2><p class="big">${(game as SoloGame).score(solo)}</p><p>Watch the big screen while the others finish!</p></div>`);
    } else if (phase.phase === "playing" && game?.kind === "arena" && participating() && roster.find((p) => p.id === me)?.out) {
        setOverlay(`<div class="tag">OUT — spectating</div>`);
    } else if (phase.phase === "lobby") {
        setOverlay(`<div class="panel"><h2>YOU'RE IN!</h2><p>${roster.filter((p) => p.connected).length} players joined</p><p>Waiting for the host…</p></div>`);
    } else {
        lastCount = "";
        setOverlay("");
    }
}

function attract(t: number) {
    clear(ctx, "#05050f");
    const hue = (t / 20) % 360;
    text(ctx, "ARCADE", 500, 420, 120, `hsl(${hue},100%,60%)`, "center", 30);
    text(ctx, "GET READY", 500, 580, 44, Math.floor(t / 500) % 2 ? "#fff" : "#666");
    scanlines(ctx);
}

setInterval(updateWho, 500);
requestAnimationFrame(frame);
