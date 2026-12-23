// Finds local files that a deck refers to but that don't exist (or differ in
// upper/lower case, which works on some computers but not on GitHub Pages) and
// ids used more than once in a deck.
// Usage: bun tools/check-decks.ts [FOLDER]   (default: this repo)
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

// Blanks out what the browser never treats as markup: code samples and HTML
// comments, except the comments reveal.js reads (.slide: and .element:).
// Line breaks stay, so reported line numbers are right.
export function visibleMarkup(source: string): string {
    const blank = (text: string) => text.replace(/[^\n]/g, " ");
    return source
        .replace(/^([ \t]*)(`{3,}|~{3,})[^\n]*\n[\s\S]*?^[ \t]*\2[ \t]*$/gm, blank)
        .replace(/<!--(?!\s*\.(?:slide|element):)[\s\S]*?-->/g, blank)
        .replace(/(`+)(?!`)[^\n]*?[^`\n]\1(?!`)/g, blank);
}

const HTML_PATTERNS = [
    /\s(?:src|href|poster|data-src|data-background(?:-image|-video|-iframe)?)\s*=\s*"([^"]*)"/g,
    /\s(?:src|href|poster|data-src|data-background(?:-image|-video|-iframe)?)\s*=\s*'([^']*)'/g,
    /\]\(\s*<([^>\n]+)>/g,
    /\]\(\s*([^\s<)]+)/g,
    /url\(\s*["']?([^"')]+)["']?\s*\)/g,
];
const CSS_PATTERNS = [/url\(\s*["']?([^"')]+)["']?\s*\)/g, /@import\s+["']([^"']+)["']/g];
const JS_PATTERNS = [/\bfrom\s+["'](\.[^"']+)["']/g, /\bimport\s*\(?\s*["'](\.[^"']+)["']/g];

function isLocalFile(ref: string): boolean {
    if (!ref || ref.startsWith("#") || ref.startsWith("//") || /^[a-z][a-z0-9+.-]*:/i.test(ref)) {
        return false;
    }
    // data-background also takes colors and gradients.
    return /[./]/.test(ref) && !/[(){}]/.test(ref);
}

// "ok", "missing", or the real name when only upper/lower case differs.
export function lookup(path: string, root: string): string {
    let current = root;
    for (const part of relative(root, path).split("/").filter(Boolean)) {
        if (part === "..") return "missing";
        const names = statSync(current).isDirectory() ? readdirSync(current) : [];
        if (!names.includes(part)) {
            const other = names.find((name) => name.toLowerCase() === part.toLowerCase());
            return other ? relative(root, join(current, other)) : "missing";
        }
        current = join(current, part);
    }
    return "ok";
}

export function checkFile(file: string, root: string): string[] {
    const source = readFileSync(file, "utf8");
    const isHtml = file.endsWith(".html");
    const text = isHtml ? visibleMarkup(source) : source;
    const patterns = isHtml ? HTML_PATTERNS : file.endsWith(".css") ? CSS_PATTERNS : JS_PATTERNS;
    const problems: string[] = [];
    const at = (index: number) => `${relative(root, file)}:${text.slice(0, index).split("\n").length}`;

    for (const pattern of patterns) {
        for (const match of text.matchAll(pattern)) {
            const ref = match[1].trim();
            if (!isLocalFile(ref)) continue;
            let name = ref.replace(/[?#].*$/, "").replaceAll("&amp;", "&");
            try {
                name = decodeURIComponent(name);
            } catch {}
            const result = lookup(resolve(dirname(file), name), root);
            if (result === "missing") problems.push(`${at(match.index)}: missing file ${ref}`);
            else if (result !== "ok") problems.push(`${at(match.index)}: ${ref} differs in case from ${result}`);
        }
    }

    if (isHtml) {
        const seen = new Map<string, string>();
        for (const match of text.matchAll(/<[^>]*?\sid\s*=\s*["']([^"']+)["']/g)) {
            const first = seen.get(match[1]);
            if (first) problems.push(`${at(match.index)}: duplicate id ${match[1]} (first at ${first})`);
            else seen.set(match[1], at(match.index));
        }
    }
    return problems;
}

export function checkAll(root: string): string[] {
    const files = ["index.html"];
    for (const entry of readdirSync(root, { withFileTypes: true })) {
        if (!entry.isDirectory() || entry.name.startsWith(".") || ["node_modules", "tools"].includes(entry.name)) continue;
        for (const name of readdirSync(join(root, entry.name))) {
            if (/\.(html|css|js)$/.test(name)) files.push(join(entry.name, name));
        }
    }
    return files.filter((file) => existsSync(join(root, file))).flatMap((file) => checkFile(join(root, file), root));
}

if (import.meta.main) {
    const problems = checkAll(resolve(process.argv[2] ?? join(import.meta.dir, "..")));
    for (const problem of problems) console.log(problem);
    console.log(problems.length ? `${problems.length} problem(s) found.` : "No problems found.");
    process.exit(problems.length ? 1 : 0);
}
