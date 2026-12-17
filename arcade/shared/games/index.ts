// Game registry. Add new games here; the picker shows them in this order.
import type { Game } from "../types";
import { blob } from "./blob/index";
import { blocks } from "./blocks/index";
import { ctf } from "./ctf/index";
import { maze } from "./maze/index";
import { memory } from "./memory/index";
import { merge } from "./merge/index";
import { runner } from "./runner/index";
import { snake } from "./snake/index";
import { sumo } from "./sumo/index";
import { territory } from "./territory/index";
import { tower } from "./tower/index";
import { trails } from "./trails/index";

export const games: Game[] = [blocks, maze, runner, merge, memory, snake, blob, trails, territory, sumo, ctf, tower];

export function getGame(id: string): Game | undefined {
    return games.find((g) => g.id === id);
}
