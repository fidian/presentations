import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkAll } from "./check-decks.ts";
import { serve } from "./serve.ts";

let base: string;
let root: string;
let server: ReturnType<typeof serve>;

beforeAll(() => {
    base = mkdtempSync(join(tmpdir(), "presentations-"));
    root = join(base, "site");
    for (const dir of ["deck", ".git", "node_modules"]) mkdirSync(join(root, dir), { recursive: true });
    writeFileSync(join(base, "secret.txt"), "secret");
    writeFileSync(join(root, ".git/config"), "secret");
    writeFileSync(join(root, "node_modules/x.js"), "secret");
    symlinkSync(join(base, "secret.txt"), join(root, "deck/link.txt"));
    writeFileSync(join(root, "deck/movie.mp4"), "0123456789");
    writeFileSync(join(root, "deck/photo.jpg"), "x");
    writeFileSync(
        join(root, "deck/index.html"),
        [
            '<p id="a"></p><img src="photo.jpg">',
            '<img src="gone.png"> ![](also-gone.png) <a href="https://example.com/x.png">',
            '<!-- .slide: data-background="Photo.jpg" --> <!-- <img src="old.png"> -->',
            "```",
            '<img src="sample.png">',
            "```",
            '`<img src="sample.png">` <!-- .slide: data-background="#123456" -->',
            '<p id="a"></p>',
        ].join("\n"),
    );
    server = serve({ root, port: 0 });
});

afterAll(() => {
    server.stop();
    rmSync(base, { recursive: true });
});

// node:http sends the path as written; fetch() would tidy up "..".
function get(path: string, headers = {}): Promise<{ status: number; body: string; headers: Record<string, unknown> }> {
    return new Promise((done, fail) => {
        const { port } = new URL(server.url);
        request({ host: "127.0.0.1", port, path, headers }, (response) => {
            let body = "";
            response.on("data", (chunk) => (body += chunk));
            response.on("end", () => done({ status: response.statusCode!, body, headers: response.headers }));
        })
            .on("error", fail)
            .end();
    });
}

test("serves decks with the reload script", async () => {
    const page = await get("/deck/");
    expect(page.status).toBe(200);
    expect(page.body).toContain("WebSocket");
    expect((await get("/deck")).headers.location).toBe("./deck/");
});

test.each([
    "/../secret.txt",
    "/deck/..%2f..%2fsecret.txt",
    "/%2e%2e/secret.txt",
    "/deck/link.txt",
    "/.git/config",
    "/node_modules/x.js",
    "/%",
    "/none",
])("does not serve %s", async (path) => {
    const page = await get(path);
    expect(page.status).toBe(404);
    expect(page.body).not.toContain("secret");
});

test("serves byte ranges", async () => {
    const part = async (range: string) => {
        const { status, body } = await get("/deck/movie.mp4", { Range: range });
        return [status, body];
    };
    expect(await part("bytes=2-4")).toEqual([206, "234"]);
    expect(await part("bytes=7-")).toEqual([206, "789"]);
    expect(await part("bytes=-2")).toEqual([206, "89"]);
    expect(await part("bytes=99-")).toEqual([416, ""]);
});

test("reloads pages when a deck changes", async () => {
    const socket = new WebSocket(`${server.url.replace("http", "ws").replace("localhost", "127.0.0.1")}.live-reload`);
    await new Promise((done) => (socket.onopen = done));
    const reloaded = new Promise((done) => (socket.onmessage = done));
    writeFileSync(join(root, "deck/new.css"), "");
    await reloaded;
    socket.close();
});

test("finds missing files, case differences and duplicate ids", () => {
    expect(checkAll(root).sort()).toEqual([
        "deck/index.html:2: missing file also-gone.png",
        "deck/index.html:2: missing file gone.png",
        "deck/index.html:3: Photo.jpg differs in case from deck/photo.jpg",
        "deck/index.html:8: duplicate id a (first at deck/index.html:1)",
    ]);
});
