// Serves the presentations, plus the arcade when ../arcade
// (https://github.com/fidian/arcade) is checked out next to this repo.
// Usage: bun run start   (see serve.ts for settings; ARCADE_DIR moves the arcade)
import { existsSync } from "node:fs";
import { join } from "node:path";
import { serveSlides } from "./serve.ts";

serveSlides();

const arcadeDir = process.env.ARCADE_DIR ?? join(import.meta.dir, "..", "..", "arcade");
if (existsSync(join(arcadeDir, "server/index.ts"))) {
    const arcade = Bun.spawn([process.execPath, "server/index.ts"], {
        cwd: arcadeDir,
        stdio: ["ignore", "inherit", "inherit"],
    });
    const stop = () => {
        arcade.kill();
        process.exit(0);
    };
    process.on("SIGINT", stop);
    process.on("SIGTERM", stop);
    arcade.exited.then((code) => {
        console.error(`The arcade stopped (exit code ${code}).`);
        process.exit(code || 1);
    });
} else {
    console.log(`Arcade not found at ${arcadeDir}; starting slides only.`);
}
